// `tug find`: zero-config seam discovery, parallel reach mapping, and parallel fail-fast breaking.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validity } from "../../ast/breaks.ts";
import { placeProbes } from "../../ast/probe.ts";
import { applyEdit } from "../../ast/script.ts";
import { findSymbol, parseSource } from "../../ast/source.ts";
import { TargetError } from "../../core/errors.ts";
import type { Break, BreakResult, RunnerOption } from "../../core/types.ts";
import { matchesTestFilter, testFiles } from "../../infra/test-discovery.ts";
import { type Copy, makeCopy } from "../../infra/worktree.ts";
import { parseTest } from "../../ledger/schema.ts";
import { detectRunnerForFile, hasLocalRunnerBin } from "../../runtime/detect.ts";
import { judge } from "../../runtime/judge.ts";
import { runTests } from "../../runtime/runner.ts";
import {
  type CandidateResult,
  candidatesIn,
  type FindResult,
  type Target,
  type TargetResult,
  uniqueSnippet,
} from "./candidates.ts";
import { mapReachInParallel, type Planned, runFailFast } from "./reach.ts";

export type { Target } from "./candidates.ts";
export { formatFind, formatPropose } from "./format.ts";
export { diffTargets, hotspots } from "./hotspots.ts";

type FindOptions = {
  timeoutMs: number;
  jobs?: number;
  runner?: RunnerOption;
  tests?: string[];
  keep?: boolean;
  log?: (line: string) => void;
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

  try {
    // 1. Collect candidates with probe IDs.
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

    const filters = opts.tests ?? [];
    const files: string[] = [];
    for (const f of testFiles(copy.root).filter((f) => matchesTestFilter(f, filters))) {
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

    // 2. Parallel runtime reach mapping across isolated worker copies.
    const workerCount = Math.max(1, Math.min(jobs, files.length || 1));
    const workerRoots = [copy.root];
    for (let i = 1; i < workerCount; i++) {
      const c = makeCopy(root);
      extras.push(c);
      workerRoots.push(c.root);
    }
    const { reachedBy, baseline, failingFiles } = await mapReachInParallel({
      workerRoots,
      files,
      scratch,
      original,
      live,
      buildProbedMap,
      runOn,
      log,
    });

    // 3 & 4. Plan and execute breaks in parallel with fastest-first fail-fast + sticky retry.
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

    const breakWorkerCount = Math.max(1, Math.min(jobs, jobsToRun.length || 1));
    while (workerRoots.length < breakWorkerCount) {
      const c = makeCopy(root);
      extras.push(c);
      workerRoots.push(c.root);
    }
    let next = 0;
    await Promise.all(
      workerRoots.slice(0, breakWorkerCount).map(async (copyRoot) => {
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
            const r = await runFailFast(runOn, copyRoot, list);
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
        p.result.note =
          valid.find((b) => b.outcome !== "detected" && b.note)?.note ??
          (valid.length ? "some breaks could not be confirmed" : "no valid breaks");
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
    for (const c of extras) c.remove();
    rmSync(scratch, { recursive: true, force: true });
    copy.remove();
  }
}
