// Verification engine shared by `tug prove` and `tug guard`:
// measures runtime reach via non-destructive probes, then executes seam breaks in parallel
// across isolated copies with 2-run confirmation.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { oneLine } from "../core/text.ts";
import type {
  BreakResult,
  ClaimResult,
  JoinResult,
  Proof,
  RunnerOption,
  TestRef,
} from "../core/types.ts";
import { testFiles } from "../infra/test-discovery.ts";
import { copyPool, makeCopy } from "../infra/worktree.ts";
import { type Claim, parseTest } from "../ledger/schema.ts";
import { readDisclosed } from "../ledger/state.ts";
import { failed, failuresOf, judge } from "../runtime/judge.ts";
import { clearHits, readHits, startHttpSink } from "../runtime/probe-sink.ts";
import { runTests } from "../runtime/runner.ts";
import {
  buildProbedFiles,
  type ExtraBreaksFn,
  finalizeClaimStates,
  planBreakJobs,
  type ResolvedSeam,
  resolveSeam,
} from "./plan.ts";

type VerifyOptions = {
  timeoutMs: number;
  jobs?: number;
  runner?: RunnerOption;
  keep?: boolean;
  log?: (line: string) => void;
  /** Include previously disclosed hidden breaks from `.tug/disclosed.json` (default true). */
  includeDisclosed?: boolean;
  /** Extra breaks per seam, applied after shown ones (tug guard's holdout breaks). */
  extraBreaks?: ExtraBreaksFn;
  /** Whether a surviving break must survive a second run to count (tug guard's regressions). */
  recheck?: (claim: Claim, join: JoinResult, b: BreakResult) => boolean;
};

export async function verifyClaims(
  root: string,
  claims: Claim[],
  opts: VerifyOptions,
): Promise<Proof> {
  const log = opts.log ?? (() => {});
  const t0 = performance.now();
  const startedAt = new Date().toISOString();
  const jobs = Math.max(1, opts.jobs ?? 1);
  const copy = makeCopy(root, opts.keep ? { keep: true } : {});
  if (opts.keep) log(`copy: ${copy.root}`);
  const workers = copyPool(root, copy, jobs);
  const scratch = mkdtempSync(join(tmpdir(), "tug-run-"));
  const hitsFile = join(scratch, "hits");
  const http = startHttpSink();
  const target = { file: hitsFile, url: http.url };
  const disclosedAll = opts.includeDisclosed === false ? [] : readDisclosed(root);
  let testRuns = 0;

  const runOn = (copyRoot: string, tests: TestRef[], sink = hitsFile) => {
    testRuns++;
    return runTests(copyRoot, tests, {
      timeoutMs: opts.timeoutMs,
      env: { TUG_PROBE: sink, CT_PROBE: sink },
      scratch,
      runner: opts.runner ?? "auto",
    });
  };
  const writeOn = (copyRoot: string, file: string, text: string) =>
    writeFileSync(join(copyRoot, file), text);

  try {
    const results = new Map<string, ClaimResult>();
    const resolved = new Map<string, ResolvedSeam[]>();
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
      const rs: ResolvedSeam[] = [];
      for (const j of c.seams) {
        const r = resolveSeam(copy.root, j, c.id);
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
    const restoreOn = (copyRoot: string) => {
      for (const [f, t] of original) writeOn(copyRoot, f, t);
    };

    // 1. Reach.
    const baseline = new Map<string, number>();
    const reached = new Map<number, Set<"file" | "http">>();

    const autoClaims = claims.filter((c) => resolved.has(c.id) && c.tests.length === 0);
    if (autoClaims.length > 0) {
      const probed = buildProbedFiles(original, resolved, results, target);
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

    // Only identical ordered selections share reach. Each group gets private sinks,
    // so even delayed browser events cannot be attributed to another selection.
    const groups = new Map<string, Claim[]>();
    for (const c of claims) {
      if (!resolved.has(c.id) || !c.tests.length) continue;
      const key = JSON.stringify(c.tests.map((t) => t.raw));
      const group = groups.get(key) ?? [];
      group.push(c);
      groups.set(key, group);
    }
    let serial = 0;
    await workers.run([...groups.values()], async (group, dir) => {
      const first = group[0];
      if (!first) return;
      const files = new Map<string, string>();
      const local = new Map<string, ResolvedSeam[]>();
      for (const c of group) {
        const rs = resolved.get(c.id) ?? [];
        local.set(c.id, rs);
        for (const x of rs) files.set(x.seam.file, original.get(x.seam.file) as string);
      }
      const sink = join(scratch, `group-${serial++}`);
      const server = startHttpSink();
      try {
        const patches = buildProbedFiles(files, local, results, { file: sink, url: server.url });
        for (const c of group) if (!local.has(c.id)) resolved.delete(c.id);
        if (!local.size) return;
        for (const [f, t] of patches) writeOn(dir, f, t);
        const r = await runOn(dir, first.tests, sink);
        for (const [f, t] of files) writeOn(dir, f, t);
        let hits = readHits(sink);
        if (!failed(r) && [...local.values()].some((rs) => rs.some((x) => !hits.has(x.probe)))) {
          await Bun.sleep(100);
          hits = readHits(sink);
        }
        const clean = failed(r) ? await runOn(dir, first.tests, sink) : undefined;
        for (const [id, rs] of local) {
          const res = results.get(id) as ClaimResult;
          if (clean) {
            if (failed(clean)) {
              res.reason = "tests fail even without any break";
              res.failing = failuresOf(clean);
            } else res.reason = "tests fail with probe inserted (tug bug)";
          } else if (!r.cases.length) res.reason = `no matching test ran: ${res.tests.join(", ")}`;
          if (res.reason !== undefined) {
            resolved.delete(id);
            log(`reach  ${id}  undetermined`);
            continue;
          }
          baseline.set(id, r.ms);
          for (const x of rs) {
            const via = new Set<"file" | "http">();
            if (hits.has(x.probe)) via.add("file");
            if (server.hits.has(x.probe)) via.add("http");
            reached.set(x.probe, via);
          }
          log(
            `reach  ${id}  ${rs.map((x) => (reached.get(x.probe)?.size ? "reached" : "unreached")).join(" ")}`,
          );
        }
      } finally {
        server.stop();
      }
    });

    // 2. Plan & 3. Execute breaks in parallel across isolated copies.
    const jobsToRun = planBreakJobs({
      claims,
      resolved,
      results,
      original,
      reached,
      baseline,
      effectiveTests,
      disclosedAll,
      ...(opts.extraBreaks ? { extraBreaks: opts.extraBreaks } : {}),
    });

    await workers.run(jobsToRun, async (job, copyRoot) => {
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
    finalizeClaimStates(claims, resolved, results);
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
    workers.close();
    http.stop();
    rmSync(scratch, { recursive: true, force: true });
    copy.remove();
  }
}
