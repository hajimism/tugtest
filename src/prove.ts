// tug prove: measure reach with probes only, then break seams in parallel with breaks only,
// confirming every detection twice. Supports:
//   - thin ledger claims with omitted `tests:` (auto-resolved from runtime reach map)
//   - `code:` and `order:` seams
//   - previously disclosed hidden breaks from `.tug/disclosed.json`
//   - parallel worker pool (`jobs`)
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Break,
  type BreakKind,
  generateBreaks,
  generateOrderBreaks,
  ledgerBreak,
  locateOrder,
  validity,
} from "./breaks.ts";
import { type Copy, makeCopy } from "./copy.ts";
import { testFiles } from "./find.ts";
import { type BreakOutcome, type Failure, failed, failuresOf, judge } from "./judge.ts";
import { type Claim, parseTest, type Seam, type TestRef } from "./ledger.ts";
import { clearHits, placeProbes, readHits, startHttpSink } from "./probe.ts";
import { readDisclosed } from "./results.ts";
import { type RunnerOption, runTests } from "./run.ts";
import { applyEdit, type Span } from "./script.ts";
import { findSymbol, locateCode, parseSource } from "./symbols.ts";

export type JoinState = "held" | "survived" | "unreached" | "undetermined";
export type ClaimState = JoinState | "untested";

export type { BreakOutcome, Failure } from "./judge.ts";

export type BreakResult = {
  kind: BreakKind;
  from: "generated" | "ledger" | "hidden" | "disclosed";
  doing: string;
  replaces: string;
  with: string;
  outcome: BreakOutcome;
  ms: number;
  runs: number;
  failures?: Failure[];
  note?: string;
};

export type JoinResult = {
  in: string;
  code: string;
  /** sha256 of the symbol's text when proved; a change means the claim needs proving again. */
  symbolHash: string;
  reached: boolean;
  /** Which sink heard the probe. */
  via: ("file" | "http")[];
  state: JoinState;
  breaks: BreakResult[];
};

export type ClaimResult = {
  id: string;
  state: ClaimState;
  reason?: string;
  /** When the tests fail with nothing broken: which ones. */
  failing?: Failure[];
  tests: string[];
  joins: JoinResult[];
};

export type Proof = {
  version: 1;
  commit?: string;
  dirty: boolean;
  startedAt: string;
  ms: number;
  testRuns: number;
  claims: ClaimResult[];
};

export type ProveOptions = {
  timeoutMs: number;
  jobs?: number;
  runner?: RunnerOption;
  keep?: boolean;
  log?: (line: string) => void;
  /** Include previously disclosed hidden breaks from `.tug/disclosed.json` (default true). */
  includeDisclosed?: boolean;
  /** More breaks for a seam, applied after the shown ones (tug guard's hidden breaks). */
  extraBreaks?: (claim: Claim, seam: Seam, text: string, loc: Span, symbolLoc: Span) => Break[];
  /** Whether a break that survived must survive a second run to count (tug guard's regressions). */
  recheck?: (claim: Claim, join: JoinResult, b: BreakResult) => boolean;
};

const RANK: Record<JoinState, number> = { held: 0, undetermined: 1, survived: 2, unreached: 3 };

export const sha256 = (text: string) =>
  `sha256:${new Bun.CryptoHasher("sha256").update(text).digest("hex")}`;

type Resolved = {
  seam: Seam;
  code: string;
  loc: Span;
  symbolLoc: Span;
  symbolText: string;
  probe: number;
};

function resolve(root: string, j: Seam): Omit<Resolved, "probe"> | string {
  let text: string;
  try {
    text = readFileSync(join(root, j.file), "utf8");
  } catch {
    return `${j.in}: file not found (run \`tug check\`)`;
  }
  const s = findSymbol(parseSource(j.file, text), j.symbol);
  if (!s.ok) return `${j.in}: symbol missing or ambiguous (run \`tug check\`)`;
  const symbolLoc: Span = { start: s.symbol.start, end: s.symbol.end };
  const symbolText = text.slice(s.symbol.start, s.symbol.end);

  if (j.code !== undefined) {
    const loc = locateCode(text, s.symbol, j.code);
    if (!loc.ok) return `${j.in}: seam code missing or not unique (run \`tug check\`)`;
    return { seam: j, code: j.code, loc, symbolLoc, symbolText };
  }
  if (j.order !== undefined) {
    const ord = locateOrder(j.file, text, symbolLoc, j.order);
    if (!ord.ok) return `${j.in}: call "${ord.missing}" not found in declared order`;
    const first = ord.spans[0] as Span;
    return { seam: j, code: `order:${j.order.join("->")}`, loc: first, symbolLoc, symbolText };
  }
  return `${j.in}: seam needs code or order`;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Runs async tasks with bounded worker concurrency, each task receiving an exclusive Copy. */
async function runWithCopies<T>(
  root: string,
  primary: Copy,
  maxWorkers: number,
  tasks: T[],
  fn: (task: T, copyRoot: string) => Promise<void>,
): Promise<void> {
  if (tasks.length === 0) return;
  const workerCount = Math.max(1, Math.min(maxWorkers, tasks.length));
  const extras: Copy[] = [];
  const roots = [primary.root];
  for (let i = 1; i < workerCount; i++) {
    const c = makeCopy(root);
    extras.push(c);
    roots.push(c.root);
  }
  let next = 0;
  try {
    await Promise.all(
      roots.map(async (copyRoot) => {
        while (next < tasks.length) {
          const idx = next++;
          const task = tasks[idx];
          if (task !== undefined) await fn(task, copyRoot);
        }
      }),
    );
  } finally {
    for (const c of extras) c.remove();
  }
}

export async function prove(root: string, claims: Claim[], opts: ProveOptions): Promise<Proof> {
  const log = opts.log ?? (() => {});
  const t0 = performance.now();
  const startedAt = new Date().toISOString();
  const jobs = Math.max(1, opts.jobs ?? 1);
  const copy = makeCopy(root, opts.keep ? { keep: true } : {});
  if (opts.keep) log(`copy: ${copy.root}`);
  const scratch = mkdtempSync(join(tmpdir(), "tug-run-"));
  const hitsFile = join(scratch, "hits");
  const http = startHttpSink();
  const target = { file: hitsFile, url: http.url };
  const disclosedAll = opts.includeDisclosed === false ? [] : readDisclosed(root);
  let testRuns = 0;
  const runOn = (copyRoot: string, tests: TestRef[]) => {
    testRuns++;
    return runTests(copyRoot, tests, {
      timeoutMs: opts.timeoutMs,
      env: { TUG_PROBE: hitsFile, CT_PROBE: hitsFile },
      scratch,
      runner: opts.runner ?? "auto",
    });
  };

  try {
    const results = new Map<string, ClaimResult>();
    const resolved = new Map<string, Resolved[]>();
    const effectiveTests = new Map<string, TestRef[]>();
    let probeId = 0;

    for (const c of claims) {
      const base: ClaimResult = {
        id: c.id,
        state: "undetermined",
        tests: c.tests.map((t) => t.raw),
        joins: [],
      };
      results.set(c.id, base);
      if (c.seams.length === 0) {
        base.reason = "no seams declared";
        continue;
      }
      const rs: Resolved[] = [];
      for (const j of c.seams) {
        const r = resolve(copy.root, j);
        if (typeof r === "string") {
          base.reason = r;
          break;
        }
        rs.push({ ...r, probe: ++probeId });
      }
      if (base.reason === undefined) resolved.set(c.id, rs);
    }

    const original = new Map<string, string>();
    for (const rs of resolved.values())
      for (const r of rs)
        if (!original.has(r.seam.file))
          original.set(r.seam.file, readFileSync(join(copy.root, r.seam.file), "utf8"));
    const writeOn = (copyRoot: string, file: string, text: string) =>
      writeFileSync(join(copyRoot, file), text);
    const restoreOn = (copyRoot: string) => {
      for (const [f, t] of original) writeOn(copyRoot, f, t);
    };

    const probed = new Map<string, string>();
    for (;;) {
      probed.clear();
      let retry = false;
      for (const [file, text] of original) {
        const here = [...resolved.values()].flat().filter((r) => r.seam.file === file);
        const p = placeProbes(
          file,
          text,
          here.map((r) => ({ id: r.probe, loc: r.loc })),
          target,
        );
        if (p.ok) {
          probed.set(file, p.text);
          continue;
        }
        const [id] = [...resolved].find(([, rs]) => rs.some((r) => r.probe === p.id)) ?? [];
        if (id === undefined) throw new Error(p.error);
        (results.get(id) as ClaimResult).reason = `cannot place probe: ${p.error}`;
        resolved.delete(id);
        retry = true;
        break;
      }
      if (!retry) break;
    }

    // 1. Reach.
    const baseline = new Map<string, number>();
    const reached = new Map<number, Set<"file" | "http">>();

    // Auto-discover reach map once if any resolved claim omitted explicit `tests:`.
    const autoClaims = claims.filter((c) => resolved.has(c.id) && c.tests.length === 0);
    if (autoClaims.length > 0) {
      const discoveredFiles = testFiles(copy.root);
      if (discoveredFiles.length === 0) {
        for (const c of autoClaims) {
          (results.get(c.id) as ClaimResult).state = "untested";
          resolved.delete(c.id);
        }
      } else {
        const fileBaseline = new Map<string, number>();
        const probeFiles = new Map<number, string[]>();
        for (const tf of discoveredFiles) {
          for (const [f, t] of probed) writeOn(copy.root, f, t);
          clearHits(hitsFile);
          http.hits.clear();
          const r = await runOn(copy.root, [parseTest(tf)]);
          await Bun.sleep(50);
          restoreOn(copy.root);
          if (failed(r)) continue;
          fileBaseline.set(tf, r.ms);
          const fileHits = readHits(hitsFile);
          for (const c of autoClaims) {
            for (const x of resolved.get(c.id) ?? []) {
              const hitFile = fileHits.has(x.probe);
              const hitHttp = http.hits.has(x.probe);
              if (hitFile || hitHttp) {
                const via = reached.get(x.probe) ?? new Set();
                if (hitFile) via.add("file");
                if (hitHttp) via.add("http");
                reached.set(x.probe, via);
                const prev = probeFiles.get(x.probe) ?? [];
                if (!prev.includes(tf)) prev.push(tf);
                probeFiles.set(x.probe, prev);
              }
            }
          }
        }
        for (const c of autoClaims) {
          const rs = resolved.get(c.id) ?? [];
          const files = [...new Set(rs.flatMap((x) => probeFiles.get(x.probe) ?? []))];
          effectiveTests.set(c.id, files.map(parseTest));
          (results.get(c.id) as ClaimResult).tests = files;
          baseline.set(
            c.id,
            files.reduce((sum, f) => sum + (fileBaseline.get(f) ?? 0), 0),
          );
          log(
            `reach  ${c.id}  (auto: ${files.length} file(s))  ${rs.map((x) => (reached.get(x.probe)?.size ? "reached" : "unreached")).join(" ")}`,
          );
        }
      }
    }

    // Explicit `tests:` claims.
    for (const c of claims) {
      const rs = resolved.get(c.id);
      if (rs === undefined || c.tests.length === 0) continue;
      effectiveTests.set(c.id, c.tests);
      const res = results.get(c.id) as ClaimResult;
      for (const [f, t] of probed) writeOn(copy.root, f, t);
      clearHits(hitsFile);
      http.hits.clear();
      const r = await runOn(copy.root, c.tests);
      await Bun.sleep(100);
      restoreOn(copy.root);
      if (r.cases.length === 0 && r.unloaded.length === 0 && !r.killed) {
        res.reason = `no matching test ran: ${res.tests.join(", ")}`;
        resolved.delete(c.id);
        log(`reach  ${c.id}  undetermined`);
        continue;
      }
      if (failed(r)) {
        const clean = await runOn(copy.root, c.tests);
        if (failed(clean)) {
          res.reason = "tests fail even without any break";
          res.failing = failuresOf(clean);
        } else res.reason = "tests fail with probe inserted (tug bug)";
        resolved.delete(c.id);
        log(`reach  ${c.id}  undetermined`);
        continue;
      }
      baseline.set(c.id, r.ms);
      const file = readHits(hitsFile);
      for (const x of rs) {
        const via = new Set<"file" | "http">();
        if (file.has(x.probe)) via.add("file");
        if (http.hits.has(x.probe)) via.add("http");
        reached.set(x.probe, via);
      }
      log(
        `reach  ${c.id}  ${rs.map((x) => (reached.get(x.probe)?.size ? "reached" : "unreached")).join(" ")}`,
      );
    }

    // 2. Plan breaks for every reached seam.
    type BreakJob = {
      claim: Claim;
      tests: TestRef[];
      baseMs: number;
      resolved: Resolved;
      jr: JoinResult;
      br: BreakResult;
      outText: string;
      origText: string;
    };
    const jobsToRun: BreakJob[] = [];

    for (const c of claims) {
      const rs = resolved.get(c.id);
      if (rs === undefined) continue;
      const res = results.get(c.id) as ClaimResult;
      const base = baseline.get(c.id) ?? 0;
      const claimTests = effectiveTests.get(c.id) ?? c.tests;
      for (const x of rs) {
        const text = original.get(x.seam.file) as string;
        const via = reached.get(x.probe) ?? new Set();
        const jr: JoinResult = {
          in: x.seam.in,
          code: x.code,
          symbolHash: sha256(x.symbolText),
          reached: via.size > 0,
          via: [...via].sort(),
          state: "unreached",
          breaks: [],
        };
        res.joins.push(jr);
        if (!jr.reached) continue;

        const generated: Break[] = [];
        if (x.seam.generate) {
          if (x.seam.code !== undefined)
            generated.push(...generateBreaks(x.seam.file, text, x.loc, { excludeArid: false }));
          if (x.seam.order !== undefined)
            generated.push(...generateOrderBreaks(x.seam.file, text, x.symbolLoc, x.seam.order));
        }

        // Re-apply previously disclosed hidden breaks for local reproduction.
        const disclosedHere: Break[] = [];
        for (const d of disclosedAll) {
          if (d.claim !== c.id || d.in !== x.seam.in || d.code !== x.code) continue;
          const idx = text.indexOf(d.replaces, x.loc.start);
          if (idx >= x.loc.start && idx + d.replaces.length <= x.loc.end) {
            disclosedHere.push({
              kind: d.kind as BreakKind,
              edit: { start: idx, end: idx + d.replaces.length, text: d.with },
              site: x.loc,
              doing: d.doing,
            });
          }
        }

        const all: (Break & { from: BreakResult["from"] })[] = [
          ...generated.map((b) => ({ ...b, from: "generated" as const })),
          ...x.seam.breaks.map((b) => ({ ...ledgerBreak(x.loc, b), from: "ledger" as const })),
          ...disclosedHere.map((b) => ({ ...b, from: "disclosed" as const })),
          ...(opts.extraBreaks?.(c, x.seam, text, x.loc, x.symbolLoc) ?? []).map((b) => ({
            ...b,
            from: "hidden" as const,
          })),
        ];

        const seen = new Set<string>();
        for (const b of all) {
          const out = applyEdit(text, b.edit);
          if (seen.has(out)) continue;
          seen.add(out);
          const br: BreakResult = {
            kind: b.kind,
            replaces: text.slice(b.edit.start, b.edit.end),
            with: b.edit.text,
            from: b.from,
            doing: b.doing,
            outcome: "invalid",
            ms: 0,
            runs: 0,
          };
          jr.breaks.push(br);
          const bad = validity(x.seam.file, text, b.edit);
          if (bad !== undefined) {
            br.note = bad;
            continue;
          }
          jobsToRun.push({
            claim: c,
            tests: claimTests,
            baseMs: base,
            resolved: x,
            jr,
            br,
            outText: out,
            origText: text,
          });
        }
      }
    }

    // 3. Execute breaks (parallel across isolated copies when `jobs > 1`).
    await runWithCopies(root, copy, jobs, jobsToRun, async (job, copyRoot) => {
      writeOn(copyRoot, job.resolved.seam.file, job.outText);
      const j = await judge(() => runOn(copyRoot, job.tests), job.baseMs);
      job.br.outcome = j.outcome;
      job.br.ms = j.ms;
      job.br.runs = j.runs;
      if (j.note !== undefined) job.br.note = j.note;
      if (j.failures.length) job.br.failures = j.failures;
      if (job.br.outcome === "survived" && opts.recheck?.(job.claim, job.jr, job.br)) {
        const again = await judge(() => runOn(copyRoot, job.tests), job.baseMs);
        job.br.runs += again.runs;
        if (again.outcome === "survived") job.br.note = "survived twice in a row";
        else {
          job.br.outcome = "unstable";
          job.br.note = `first run survived, second run ${again.outcome}`;
          if (again.failures.length) job.br.failures = again.failures;
        }
      }
      writeOn(copyRoot, job.resolved.seam.file, job.origText);
      log(
        job.br.from === "hidden"
          ? `break  ${job.claim.id}  (hidden break)  ${job.br.outcome}`
          : `break  ${job.claim.id}  ${oneLine(job.br.replaces).slice(0, 40)} -> ${oneLine(job.br.with).slice(0, 30) || "(deleted)"}  ${job.br.outcome}`,
      );
    });

    // 4. Finalize seam and claim states.
    for (const c of claims) {
      const rs = resolved.get(c.id);
      if (rs === undefined) continue;
      const res = results.get(c.id) as ClaimResult;
      for (const jr of res.joins) {
        if (!jr.reached) {
          jr.state = "unreached";
          continue;
        }
        const valid = jr.breaks.filter((b) => b.outcome !== "invalid");
        if (valid.some((b) => b.outcome === "survived")) jr.state = "survived";
        else if (valid.length > 0 && valid.every((b) => b.outcome === "detected"))
          jr.state = "held";
        else jr.state = "undetermined";
      }
      res.state = res.joins.reduce<JoinState>(
        (a, j) => (RANK[j.state] > RANK[a] ? j.state : a),
        "held",
      );
      if (res.state === "undetermined" && res.reason === undefined) {
        const j = res.joins.find((x) => x.state === "undetermined");
        res.reason = j?.breaks.some((b) => b.outcome !== "invalid")
          ? "some breaks could not be confirmed"
          : "no valid breaks generated";
      }
    }
    restoreOn(copy.root);

    return {
      version: 1,
      ...(copy.commit ? { commit: copy.commit } : {}),
      dirty: copy.dirty,
      startedAt,
      ms: Math.round(performance.now() - t0),
      testRuns,
      claims: claims.map((c) => results.get(c.id) as ClaimResult),
    };
  } finally {
    http.stop();
    rmSync(scratch, { recursive: true, force: true });
    copy.remove();
  }
}

/** The claims a command's arguments name: an area, a whole ID, or the part after the area. */
export function selectClaims(all: Claim[], names: string[]): Claim[] | string {
  if (names.length === 0) return all;
  const out = new Set<Claim>();
  for (const n of names) {
    const hit = all.filter((c) => c.id === n || c.id.startsWith(`${n}/`) || c.id.endsWith(`/${n}`));
    if (hit.length === 0) return n;
    for (const c of hit) out.add(c);
  }
  return all.filter((c) => out.has(c));
}
