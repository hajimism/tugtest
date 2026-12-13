// Pure CLI option parsers shared across commands.
import { UsageError } from "./errors.ts";
import type { RunnerOption } from "./types.ts";

const VALID_RUNNERS = new Set<RunnerOption>(["auto", "bun", "vitest", "jest", "playwright"]);

export function parseDuration(v: string): number {
  const m = /^(\d+)(ms|s|m)$/.exec(v);
  if (!m) throw new UsageError(`"${v}" is not a valid duration (use e.g. 120s, 500ms, 2m)`);
  const n = Number(m[1]);
  return m[2] === "ms" ? n : m[2] === "s" ? n * 1000 : n * 60_000;
}

export function parseJobs(v: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--jobs "${v}" must be an integer >= 1`);
  return n;
}

export function parseRunner(v: string): RunnerOption {
  if (!VALID_RUNNERS.has(v as RunnerOption))
    throw new UsageError(`--runner "${v}" must be one of: auto, bun, vitest, jest, playwright`);
  return v as RunnerOption;
}

export function parseTargetSpec(spec: string): { file: string; symbol: string } {
  const hash = spec.indexOf("#");
  if (hash <= 0 || hash === spec.length - 1)
    throw new UsageError(`"${spec}" must be <file>#<symbol> (e.g. src/a.ts#fn)`);
  return { file: spec.slice(0, hash), symbol: spec.slice(hash + 1) };
}
