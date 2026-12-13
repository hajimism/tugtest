// tug find: discover untested integration seams without a ledger.
//
//   1. candidates  seam breaks inside each target function (arid logs excluded, module boundaries flagged)
//   2. reach map   non-destructive probes at every candidate; compatible test files run in parallel
//   3. unreached   candidates no test file reached are marked unreached and never broken
//   4. break       reached candidates are broken in parallel against only the files that reached them
//   5. list        ordered by state (unreached, survived, undetermined, detected) and boundary priority
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { type Break, generateBreaks, validity } from "./breaks.ts";
import { type Copy, makeCopy } from "./copy.ts";
import { type Failure, failed, failuresOf, judge } from "./judge.ts";
import { parseTest } from "./ledger.ts";
import { clearHits, placeProbes, readHits, startHttpSink } from "./probe.ts";
import type { BreakResult } from "./prove.ts";
import {
  detectRunnerForFile,
  hasLocalRunnerBin,
  type RunnerOption,
  type RunResult,
  runTests,
} from "./run.ts";
import { applyEdit, type Span } from "./script.ts";
import { findSymbol, locateCode, parseSource, type SymbolSpan } from "./symbols.ts";

export type CandidateState = "detected" | "survived" | "unreached" | "undetermined";

export type Candidate = {
  line: number;
  code: string;
  site: Span;
  boundary: boolean;
  breaks: Break[];
};

export type CandidateResult = {
  line: number;
  code: string;
  /** Unique verbatim snippet inside the enclosing symbol (used by `--propose` when `code` repeats). */
  uniqueCode?: string;
  boundary: boolean;
  state: CandidateState;
  reachedBy: string[];
  note?: string;
  breaks: BreakResult[];
};

export type TargetResult = {
  in: string;
  /** Fix commits that touched the function (with --hotspots). */
  fixes?: number;
  candidates: CandidateResult[];
};

export type FindResult = {
  version: 1;
  commit?: string;
  dirty: boolean;
  ms: number;
  testFiles: number;
  testRuns: number;
  /** Test files that fail with nothing broken: they reach nothing and break nothing. */
  failingFiles: { file: string; failing: Failure[] }[];
  targets: TargetResult[];
};

export type Target = {
  file: string;
  symbol: string;
  fixes?: number;
  /** Optional line ranges (from --diff) to focus candidates on changed lines. */
  lines?: [number, number][];
};

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const lineAt = (text: string, pos: number) => text.slice(0, pos).split("\n").length;
const lineText = (text: string, pos: number) => {
  const a = text.lastIndexOf("\n", pos - 1) + 1;
  const b = text.indexOf("\n", pos);
  return text.slice(a, b === -1 ? text.length : b).trim();
};

const inRanges = (line: number, ranges: [number, number][] | undefined) =>
  ranges === undefined || ranges.some(([a, b]) => line >= a && line <= b);

/** The seam candidates in `symbol`: generated breaks (excluding arid logs), grouped by node. */
export function candidatesIn(
  file: string,
  text: string,
  symbol: SymbolSpan,
  opts: { lines?: [number, number][] } = {},
): Candidate[] {
  const by = new Map<string, Candidate>();
  for (const b of generateBreaks(file, text, symbol, { excludeArid: true })) {
    const line = lineAt(text, b.site.start);
    if (!inRanges(line, opts.lines)) continue;
    const key = `${b.site.start}:${b.site.end}`;
    let c = by.get(key);
    if (c === undefined) {
      c = { line, code: "", site: b.site, boundary: Boolean(b.boundary), breaks: [] };
      by.set(key, c);
    } else if (b.boundary) {
      c.boundary = true;
    }
    c.breaks.push(b);
  }
  const out = [...by.values()].sort(
    (a, b) => a.site.start - b.site.start || b.site.end - a.site.end,
  );
  for (const c of out) {
    const condition = c.breaks.some((b) => ["drop-term", "false", "true"].includes(b.kind));
    c.code = condition
      ? lineText(text, c.site.start)
      : oneLine(text.slice(c.site.start, c.site.end));
  }
  return out;
}

/** The test files bun test would find: *.test, *_test, *.spec, *_spec, outside node_modules. */
export function testFiles(root: string): string[] {
  const glob = new Bun.Glob("**/*{.test,_test,.spec,_spec}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}");
  return [...glob.scanSync({ cwd: root, followSymlinks: false })]
    .filter((f) => !f.split("/").includes("node_modules"))
    .sort();
}

const BUN_TEST_IMPORT = /from\s+["']bun:test["']/;
const VITEST_IMPORT = /from\s+["']vitest(?:\/[^"']*)?["']/;
const PLAYWRIGHT_IMPORT = /from\s+["']@playwright\/test["']/;

/** Detects test files written explicitly for another runner so `bun test` does not waste time failing to load them. */
export function foreignRunnerOf(text: string): "vitest" | "playwright" | undefined {
  if (BUN_TEST_IMPORT.test(text)) return undefined;
  if (VITEST_IMPORT.test(text)) return "vitest";
  if (PLAYWRIGHT_IMPORT.test(text)) return "playwright";
  return undefined;
}

/** Matches a repo-relative test path against a `--tests` filter (exact path, directory prefix, or glob). */
export function matchesTestFilter(file: string, filters: string[]): boolean {
  if (filters.length === 0) return true;
  const normFile = file.replace(/^\.\//, "");
  for (const raw of filters) {
    const pat = raw.replace(/^\.\//, "").replace(/\/+$/, "");
    if (!pat) continue;
    if (normFile === pat || normFile.startsWith(`${pat}/`)) return true;
    if (/[*?[\]{}]/.test(pat) && new Bun.Glob(pat).match(normFile)) return true;
  }
  return false;
}

export class TargetError extends Error {}

export type FindOptions = {
  timeoutMs: number;
  jobs?: number;
  /** Test runner selection ("auto" detects per file across Bun, Vitest, Jest, Playwright). */
  runner?: RunnerOption;
  /** Optional list of path prefixes, file paths, or globs narrowing which test files to run. */
  tests?: string[];
  keep?: boolean;
  log?: (line: string) => void;
};

/** Computes a verbatim snippet containing `site` that `locateCode` finds uniquely inside `symbol`. */
function uniqueSnippet(text: string, symbol: SymbolSpan, site: Span, fallback: string): string {
  const exact = text.slice(site.start, site.end);
  if (locateCode(text, symbol, fallback).ok) return fallback;
  if (locateCode(text, symbol, exact).ok) return exact;
  // Expand by full lines around `site` (bounded inside `symbol`) until unique.
  let lo = site.start;
  let hi = site.end;
  for (let expand = 0; expand < 6; expand++) {
    const prevNl = text.lastIndexOf("\n", Math.max(symbol.start, lo - 1) - 1);
    lo = Math.max(symbol.start, prevNl < symbol.start ? symbol.start : prevNl + 1);
    const nextNl = text.indexOf("\n", hi);
    hi = Math.min(symbol.end, nextNl < 0 || nextNl > symbol.end ? symbol.end : nextNl);
    const slice = text.slice(lo, hi);
    if (locateCode(text, symbol, slice).ok) return slice;
    if (lo <= symbol.start && hi >= symbol.end) break;
    hi = Math.min(symbol.end, hi + 1);
  }
  return exact;
}

type ReachWorker = {
  root: string;
  hitsFile: string;
  http: ReturnType<typeof startHttpSink>;
  probed: Map<string, string>;
};

export async function find(
  root: string,
  targets: Target[],
  opts: FindOptions,
): Promise<FindResult> {
  const log = opts.log ?? (() => {});
  const t0 = performance.now();
  const jobs = Math.max(1, opts.jobs ?? 1);
  const copy = makeCopy(root, opts.keep ? { keep: true } : {});
  if (opts.keep) log(`copy: ${copy.root}`);
  const scratch = mkdtempSync(join(tmpdir(), "tug-find-"));
  let testRuns = 0;
  const runnerMode: RunnerOption = opts.runner ?? "auto";
  const runOn = (copyRoot: string, files: string[], hitsFile?: string) => {
    testRuns++;
    return runTests(copyRoot, files.map(parseTest), {
      timeoutMs: opts.timeoutMs,
      env: hitsFile ? { TUG_PROBE: hitsFile, CT_PROBE: hitsFile } : {},
      scratch,
      runner: runnerMode,
    });
  };
  const writeOn = (copyRoot: string, file: string, text: string) =>
    writeFileSync(join(copyRoot, file), text);

  const extras: Copy[] = [];
  const reachWorkers: ReachWorker[] = [];

  try {
    // 1. Candidates, each with a probe number.
    type Planned = { target: Target; candidate: Candidate; probe: number; result: CandidateResult };
    const original = new Map<string, string>();
    const planned: Planned[] = [];
    const results: TargetResult[] = [];
    for (const t of targets) {
      let text = original.get(t.file);
      if (text === undefined) {
        try {
          text = readFileSync(join(copy.root, t.file), "utf8");
        } catch {
          throw new TargetError(`${t.file}: file not found`);
        }
        original.set(t.file, text);
      }
      const s = findSymbol(parseSource(t.file, text), t.symbol);
      if (!s.ok)
        throw new TargetError(
          `${t.file}#${t.symbol}: symbol ${s.reason === "ambiguous" ? `is ambiguous (${s.candidates.join(", ")})` : "not found"}`,
        );
      const tr: TargetResult = {
        in: `${t.file}#${s.symbol.path}`,
        ...(t.fixes !== undefined ? { fixes: t.fixes } : {}),
        candidates: [],
      };
      results.push(tr);
      for (const c of candidatesIn(t.file, text, s.symbol, t.lines ? { lines: t.lines } : {})) {
        const uCode = uniqueSnippet(text, s.symbol, c.site, c.code);
        const result: CandidateResult = {
          line: c.line,
          code: c.code,
          ...(uCode !== c.code ? { uniqueCode: uCode } : {}),
          boundary: c.boundary,
          state: "unreached",
          reachedBy: [],
          breaks: [],
        };
        tr.candidates.push(result);
        planned.push({ target: t, candidate: c, probe: planned.length + 1, result });
      }
    }

    // Validate probe placement once and prune unprobeable candidates.
    const live = new Set(planned);
    const buildProbedMap = (sinkTarget: { file: string; url: string }) => {
      const probed = new Map<string, string>();
      for (const [file, text] of original) {
        for (;;) {
          const here = [...live].filter((p) => p.target.file === file);
          const r = placeProbes(
            file,
            text,
            here.map((p) => ({ id: p.probe, loc: p.candidate.site })),
            sinkTarget,
          );
          if (r.ok) {
            probed.set(file, r.text);
            break;
          }
          const p = here.find((x) => x.probe === r.id) as Planned;
          p.result.state = "undetermined";
          p.result.note = `cannot place probe: ${r.error}`;
          live.delete(p);
        }
      }
      return probed;
    };

    // Select compatible test files (apply --tests filter and check runner availability).
    const filters = opts.tests ?? [];
    const candidateFiles = testFiles(copy.root).filter((f) => matchesTestFilter(f, filters));
    const files: string[] = [];
    for (const f of candidateFiles) {
      const detected = detectRunnerForFile(copy.root, f);
      if (runnerMode !== "auto" && detected.runner !== runnerMode) {
        log(`skip   ${f}  (${detected.runner} test file; --runner ${runnerMode})`);
        continue;
      }
      if (!hasLocalRunnerBin(copy.root, detected.baseDir, detected.runner)) {
        log(`skip   ${f}  (${detected.runner} binary not installed)`);
        continue;
      }
      files.push(f);
    }

    // 2. Runtime reach map in parallel across up to `jobs` isolated copies.
    const workerCount = Math.max(1, Math.min(jobs, files.length || 1));
    const workerRoots = [copy.root];
    for (let i = 1; i < workerCount; i++) {
      const c = makeCopy(root);
      extras.push(c);
      workerRoots.push(c.root);
    }

    for (let i = 0; i < workerRoots.length; i++) {
      const wRoot = workerRoots[i] as string;
      const hitsFile = join(scratch, `hits-${i}`);
      const http = startHttpSink();
      const probed = buildProbedMap({ file: hitsFile, url: http.url });
      for (const [file, text] of probed) writeOn(wRoot, file, text);
      reachWorkers.push({ root: wRoot, hitsFile, http, probed });
    }

    const reachedBy = new Map<number, string[]>();
    const baseline = new Map<string, number>();
    const failingFiles: FindResult["failingFiles"] = [];
    let nextReach = 0;

    await Promise.all(
      reachWorkers.map(async (w) => {
        while (nextReach < files.length) {
          const f = files[nextReach++];
          if (!f) break;
          clearHits(w.hitsFile);
          w.http.hits.clear();
          const r = await runOn(w.root, [f], w.hitsFile);
          await Bun.sleep(25);
          if (failed(r)) {
            if (r.unloaded.length > 0) {
              failingFiles.push({ file: f, failing: failuresOf(r) });
              log(`reach  ${f}  fails to load`);
              continue;
            }
            for (const [file, text] of original) writeOn(w.root, file, text);
            const clean = await runOn(w.root, [f]);
            for (const [file, text] of w.probed) writeOn(w.root, file, text);
            if (failed(clean)) {
              failingFiles.push({ file: f, failing: failuresOf(clean) });
              log(`reach  ${f}  fails without breaks`);
            } else log(`reach  ${f}  fails with probe inserted (tug bug)`);
            continue;
          }
          baseline.set(f, r.ms);
          const hits = readHits(w.hitsFile);
          let n = 0;
          for (const p of live)
            if (hits.has(p.probe) || w.http.hits.has(p.probe)) {
              const list = reachedBy.get(p.probe) ?? [];
              list.push(f);
              reachedBy.set(p.probe, list);
              n++;
            }
          log(`reach  ${f}  ${n} candidate(s)`);
        }
      }),
    );

    // Restore original unprobed sources on all worker copies before breaking, and stop HTTP sinks.
    for (const w of reachWorkers) {
      w.http.stop();
      for (const [file, text] of original) writeOn(w.root, file, text);
    }
    reachWorkers.length = 0;

    // Preserve deterministic file order in reachedBy regardless of parallel completion order.
    for (const list of reachedBy.values()) list.sort();
    failingFiles.sort((a, b) => a.file.localeCompare(b.file));

    // 3 & 4. Plan and execute breaks in parallel against only the reaching test files.
    type FindJob = {
      planned: Planned;
      by: string[];
      baseMs: number;
      origText: string;
      outText: string;
      b: Break;
      br: BreakResult;
    };
    const jobsToRun: FindJob[] = [];
    for (const p of live) {
      const by = reachedBy.get(p.probe) ?? [];
      p.result.reachedBy = by;
      if (by.length === 0) continue;
      const text = original.get(p.target.file) as string;
      const base = by.reduce((ms, f) => ms + (baseline.get(f) ?? 0), 0);
      for (const b of p.candidate.breaks) {
        const br: BreakResult = {
          kind: b.kind,
          from: "generated",
          replaces: text.slice(b.edit.start, b.edit.end),
          with: b.edit.text,
          doing: b.doing,
          outcome: "invalid",
          ms: 0,
          runs: 0,
        };
        p.result.breaks.push(br);
        const bad = validity(p.target.file, text, b.edit);
        if (bad !== undefined) {
          br.note = bad;
          continue;
        }
        jobsToRun.push({
          planned: p,
          by,
          baseMs: base,
          origText: text,
          outText: applyEdit(text, b.edit),
          b,
          br,
        });
      }
    }

    /** Runs reaching files fastest-first and stops on the first failing file (fail-fast). */
    const runFailFast = async (copyRoot: string, orderedFiles: string[]): Promise<RunResult> => {
      if (orderedFiles.length <= 1) return runOn(copyRoot, orderedFiles);
      const allCases: RunResult["cases"] = [];
      const allUnloaded: string[] = [];
      let totalMs = 0;
      let lastTail = "";
      for (const f of orderedFiles) {
        const r = await runOn(copyRoot, [f]);
        totalMs += r.ms;
        lastTail = r.tail;
        allCases.push(...r.cases);
        allUnloaded.push(...r.unloaded);
        if (failed(r)) {
          return {
            cases: allCases,
            unloaded: allUnloaded,
            exitCode: r.exitCode,
            killed: r.killed,
            ms: totalMs,
            tail: lastTail,
          };
        }
      }
      return {
        cases: allCases,
        unloaded: allUnloaded,
        exitCode: 0,
        killed: false,
        ms: totalMs,
        tail: lastTail,
      };
    };

    const breakWorkerCount = Math.max(1, Math.min(jobs, jobsToRun.length || 1));
    while (workerRoots.length < breakWorkerCount) {
      const c = makeCopy(root);
      extras.push(c);
      workerRoots.push(c.root);
    }
    const activeBreakRoots = workerRoots.slice(0, breakWorkerCount);
    let next = 0;
    await Promise.all(
      activeBreakRoots.map(async (copyRoot) => {
        while (next < jobsToRun.length) {
          const job = jobsToRun[next++];
          if (!job) break;
          const ordered = [...job.by].sort(
            (a, b) => (baseline.get(a) ?? 0) - (baseline.get(b) ?? 0) || a.localeCompare(b),
          );
          let stickyFirst: string | undefined;
          writeOn(copyRoot, job.planned.target.file, job.outText);
          const j = await judge(async () => {
            const list = stickyFirst
              ? [stickyFirst, ...ordered.filter((f) => f !== stickyFirst)]
              : ordered;
            const r = await runFailFast(copyRoot, list);
            const failFile = r.cases.find((c) => c.status === "fail")?.file ?? r.unloaded[0];
            if (failFile) stickyFirst = failFile;
            return r;
          }, job.baseMs);
          writeOn(copyRoot, job.planned.target.file, job.origText);
          job.br.outcome = j.outcome;
          job.br.ms = j.ms;
          job.br.runs = j.runs;
          if (j.note !== undefined) job.br.note = j.note;
          if (j.failures.length) job.br.failures = j.failures;
          log(
            `break  ${job.planned.target.file}:${job.planned.candidate.line}  ${job.b.kind}  ${job.br.outcome}`,
          );
        }
      }),
    );

    for (const p of live) {
      if (p.result.reachedBy.length === 0) continue;
      const valid = p.result.breaks.filter((b) => b.outcome !== "invalid");
      p.result.state = valid.some((b) => b.outcome === "survived")
        ? "survived"
        : valid.length > 0 && valid.every((b) => b.outcome === "detected")
          ? "detected"
          : "undetermined";
      if (p.result.state === "undetermined" && p.result.note === undefined)
        p.result.note = valid.length ? "some breaks could not be confirmed" : "no valid breaks";
    }

    return {
      version: 1,
      ...(copy.commit ? { commit: copy.commit } : {}),
      dirty: copy.dirty,
      ms: Math.round(performance.now() - t0),
      testFiles: files.length,
      testRuns,
      failingFiles,
      targets: results,
    };
  } finally {
    for (const w of reachWorkers) w.http.stop();
    for (const c of extras) c.remove();
    rmSync(scratch, { recursive: true, force: true });
    copy.remove();
  }
}

const RANK: Record<CandidateState, number> = {
  unreached: 0,
  survived: 1,
  undetermined: 2,
  detected: 3,
};
const MARK: Record<CandidateState, string> = {
  unreached: "◌ unreached",
  survived: "◍ survived",
  undetermined: "? undetermined",
  detected: "● detected",
};

const width = (s: string) =>
  [...s].reduce((w, ch) => w + ((ch.codePointAt(0) ?? 0) > 0xff ? 2 : 1), 0);
const pad = (s: string, n: number) => s + " ".repeat(Math.max(1, n - width(s)));

export function formatFind(r: FindResult): string {
  const lines: string[] = [];
  const counts: Record<CandidateState, number> = {
    unreached: 0,
    survived: 0,
    undetermined: 0,
    detected: 0,
  };
  for (const t of r.targets) {
    lines.push(t.fixes === undefined ? t.in : `${pad(t.in, 48)}${t.fixes} fix commit(s)`);
    const sorted = [...t.candidates].sort(
      (a, b) =>
        RANK[a.state] - RANK[b.state] || Number(b.boundary) - Number(a.boundary) || a.line - b.line,
    );
    for (const c of sorted) {
      counts[c.state]++;
      let detail = "";
      if (c.state === "unreached") detail = "no test reaches this seam";
      else if (c.state === "survived") {
        const by =
          c.reachedBy.slice(0, 3).join(", ") +
          (c.reachedBy.length > 3 ? ` +${c.reachedBy.length - 3} more` : "");
        const surv = c.breaks
          .filter((b) => b.outcome === "survived")
          .map((b) => `${b.doing} passes`);
        detail = `reached by ${by} · ${surv.join("; ")}`;
      } else if (c.state === "undetermined") detail = c.note ?? "";
      const head = `  ${pad(MARK[c.state], 16)}`;
      const code = c.code.length > 60 ? `${c.code.slice(0, 57)}…` : c.code;
      if (detail === "") lines.push(`${head}${code}`);
      else if (width(code) <= 30) lines.push(`${head}${pad(code, 32)}${detail}`);
      else lines.push(`${head}${code}`, `${" ".repeat(18)}${detail}`);
    }
    lines.push("");
  }
  for (const f of r.failingFiles)
    lines.push(`! skipped test file that fails without breaks: ${f.file}`);
  const total = r.targets.reduce((n, t) => n + t.candidates.length, 0);
  const s = Math.round(r.ms / 1000);
  lines.push(
    `${total} candidate(s): ${counts.unreached} unreached, ${counts.survived} survived, ${counts.detected} detected, ${counts.undetermined} undetermined`,
    `${r.testFiles} test file(s), ${r.testRuns} test run(s), ${s}s`,
  );
  return lines.join("\n");
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "seam";

/**
 * Formats unreached and survived candidates from `tug find` as a ready-to-check thin ledger YAML.
 * Uses `source: impl` so the drafted claims immediately plug into `tug ask` / `tug decide`.
 */
export function formatPropose(r: FindResult, opts: { area?: string } = {}): string {
  const firstFile = r.targets[0]?.in.split("#")[0] ?? "";
  const inferredArea =
    opts.area ??
    (firstFile
      ? slug(
          basename(dirname(firstFile)) === "src" || dirname(firstFile) === "."
            ? basename(firstFile).replace(/\.[^.]+$/, "")
            : basename(dirname(firstFile)),
        )
      : "core");

  const entries: string[] = [];
  const usedKeys = new Set<string>();
  for (const t of r.targets) {
    const [file, symbol] = t.in.split("#") as [string, string];
    const node = slug(basename(file).replace(/\.[^.]+$/, ""));
    const symSlug = slug(symbol);
    const actionable = [...t.candidates]
      .filter((c) => c.state === "survived" || c.state === "unreached")
      .sort(
        (a, b) =>
          RANK[a.state] - RANK[b.state] ||
          Number(b.boundary) - Number(a.boundary) ||
          a.line - b.line,
      );
    for (const c of actionable) {
      let key = `${node}#${symSlug}-l${c.line}`;
      let n = 2;
      while (usedKeys.has(key)) key = `${node}#${symSlug}-l${c.line}-${n++}`;
      usedKeys.add(key);

      const survDoing = c.breaks.find((b) => b.outcome === "survived")?.doing;
      const text =
        c.state === "survived" && survDoing
          ? `Seam at ${file}:${c.line} is exercised (${survDoing} currently passes unnoticed)`
          : `Seam at ${file}:${c.line} is currently unreached by tests`;
      const code = c.uniqueCode ?? c.code;
      const lines = [
        `  ${key}:`,
        `    text: ${JSON.stringify(text)}`,
        "    source: impl",
        "    seams:",
        `      - in: ${t.in}`,
        `        code: ${JSON.stringify(code)}`,
      ];
      if (c.reachedBy.length > 0) {
        lines.push(`    # reached by: ${c.reachedBy.slice(0, 3).join(", ")}`);
      }
      entries.push(lines.join("\n"));
    }
  }

  if (entries.length === 0) {
    return `# All inspected seams were detected; no new claims proposed.\narea: ${inferredArea}\nclaims: {}\n`;
  }

  return [
    "# Drafted by `tug find --propose` (review text & confirm via `tug ask` / `tug decide`).",
    `area: ${inferredArea}`,
    "",
    "claims:",
    entries.join("\n\n"),
    "",
  ].join("\n");
}
