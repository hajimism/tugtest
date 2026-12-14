// Parallel runtime reach mapping and fail-fast break execution helpers for `tug find`.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { failed, failuresOf } from "../../runtime/judge.ts";
import { clearHits, type HttpSink, readHits, startHttpSink } from "../../runtime/probe-sink.ts";
import type { RunResult } from "../../runtime/report.ts";
import type { Candidate, CandidateResult, FindResult, Target } from "./candidates.ts";

export type Planned = {
  target: Target;
  candidate: Candidate;
  probe: number;
  result: CandidateResult;
};

type ReachOutcome = {
  reachedBy: Map<number, string[]>;
  baseline: Map<string, number>;
  failingFiles: FindResult["failingFiles"];
};

type RunOnFn = (copyRoot: string, files: string[], hitsFile?: string) => Promise<RunResult>;

const writeOn = (copyRoot: string, file: string, text: string) =>
  writeFileSync(join(copyRoot, file), text);

/** Maps which test files reach each candidate in parallel across isolated worker copies. */
export async function mapReachInParallel(params: {
  workerRoots: string[];
  files: string[];
  scratch: string;
  original: Map<string, string>;
  live: Set<Planned>;
  buildProbedMap: (sinkTarget: { file: string; url: string }) => Map<string, string>;
  runOn: RunOnFn;
  log: (line: string) => void;
}): Promise<ReachOutcome> {
  type ReachWorker = {
    root: string;
    hitsFile: string;
    http: HttpSink;
    probed: Map<string, string>;
  };

  const workers: ReachWorker[] = [];
  const reachedBy = new Map<number, string[]>();
  const baseline = new Map<string, number>();
  const failingFiles: FindResult["failingFiles"] = [];

  try {
    for (let i = 0; i < params.workerRoots.length; i++) {
      const wRoot = params.workerRoots[i] as string;
      const hitsFile = join(params.scratch, `hits-${i}`);
      const http = startHttpSink();
      const probed = params.buildProbedMap({ file: hitsFile, url: http.url });
      for (const [file, text] of probed) writeOn(wRoot, file, text);
      workers.push({ root: wRoot, hitsFile, http, probed });
    }

    let nextReach = 0;
    await Promise.all(
      workers.map(async (w) => {
        while (nextReach < params.files.length) {
          const f = params.files[nextReach++];
          if (!f) break;
          clearHits(w.hitsFile);
          w.http.hits.clear();
          const r = await params.runOn(w.root, [f], w.hitsFile);
          await Bun.sleep(25);
          if (failed(r)) {
            if (r.unloaded.length > 0) {
              failingFiles.push({ file: f, failing: failuresOf(r) });
              params.log(`reach  ${f}  fails to load`);
              continue;
            }
            for (const [file, text] of params.original) writeOn(w.root, file, text);
            const clean = await params.runOn(w.root, [f]);
            for (const [file, text] of w.probed) writeOn(w.root, file, text);
            if (failed(clean)) {
              failingFiles.push({ file: f, failing: failuresOf(clean) });
              params.log(`reach  ${f}  fails without breaks`);
            } else params.log(`reach  ${f}  fails with probe inserted (tug bug)`);
            continue;
          }
          baseline.set(f, r.ms);
          const hits = readHits(w.hitsFile);
          let n = 0;
          for (const p of params.live)
            if (hits.has(p.probe) || w.http.hits.has(p.probe)) {
              const list = reachedBy.get(p.probe) ?? [];
              list.push(f);
              reachedBy.set(p.probe, list);
              n++;
            }
          params.log(`reach  ${f}  ${n} candidate(s)`);
        }
      }),
    );

    for (const list of reachedBy.values()) list.sort();
    failingFiles.sort((a, b) => a.file.localeCompare(b.file));
    return { reachedBy, baseline, failingFiles };
  } finally {
    for (const w of workers) {
      w.http.stop();
      for (const [file, text] of params.original) writeOn(w.root, file, text);
    }
  }
}

/** Runs reaching files fastest-first and stops at the first assertion or infrastructure failure. */
export async function runFailFast(
  runOn: RunOnFn,
  copyRoot: string,
  orderedFiles: string[],
): Promise<RunResult> {
  if (orderedFiles.length <= 1) return runOn(copyRoot, orderedFiles);
  let exception: RunResult | undefined;
  let totalMs = 0;
  const passed: RunResult["cases"] = [];
  for (const f of orderedFiles) {
    const r = await runOn(copyRoot, [f]);
    totalMs += r.ms;
    if (!failed(r)) {
      passed.push(...r.cases);
      continue;
    }
    const failures = failuresOf(r);
    if (
      !r.killed &&
      !r.unloaded.length &&
      failures.length &&
      failures.every((x) => x.kind === "exception")
    ) {
      exception ??= r;
      continue;
    }
    // Confirm just the decisive file. On retry it runs first, before any incidental crashes.
    return { ...r, ms: totalMs };
  }
  if (exception) return { ...exception, ms: totalMs };
  return { cases: passed, unloaded: [], exitCode: 0, killed: false, ms: totalMs, tail: "" };
}
