// Pure break outcome judgement with 2-run confirmation (shared by engine/verify and commands/find).
import type { BreakOutcome, Failure } from "../core/types.ts";
import type { Case, RunResult } from "./report.ts";

type Judgement = {
  outcome: Exclude<BreakOutcome, "invalid">;
  note?: string;
  /** The tests that failed, and why: what a detection rests on. */
  failures: Failure[];
  ms: number;
  runs: number;
};

/** A detection that took this much longer than the unbroken run is not trusted. */
const slowLimit = (baselineMs: number): number => baselineMs * 3 + 2000;

const testName = (c: Case) => c.path.join(" > ");

export function failuresOf(r: RunResult): Failure[] {
  const out: Failure[] = r.cases
    .filter((c) => c.status === "fail")
    .map((c) => ({ test: testName(c), kind: c.kind ?? "exception", message: c.message ?? "" }));
  for (const f of r.unloaded)
    out.push({ test: `${f} (load)`, kind: "exception", message: r.tail.slice(-1000) });
  return out;
}

export const failed = (r: RunResult): boolean =>
  r.killed || r.unloaded.length > 0 || r.cases.some((c) => c.status === "fail") || r.exitCode !== 0;

/** One run's outcome, before confirmation: "detected" here means only that it failed as it should. */
function outcomeOf(
  r: RunResult,
  baselineMs: number,
): { outcome: Judgement["outcome"]; note?: string } {
  if (r.killed) return { outcome: "timeout", note: "killed by timeout" };
  if (r.unloaded.length)
    return { outcome: "error", note: `test file failed to load: ${r.unloaded.join(", ")}` };
  if (r.cases.length === 0) return { outcome: "error", note: "no matching test ran" };
  const f = failuresOf(r);
  if (f.length === 0)
    return r.exitCode === 0
      ? { outcome: "survived" }
      : { outcome: "error", note: `all tests passed, but exited with code ${r.exitCode}` };
  if (f.every((x) => x.kind === "timeout"))
    return { outcome: "timeout", note: "all failures were timeouts" };
  if (r.ms > slowLimit(baselineMs))
    return { outcome: "slow", note: `failed in ${r.ms}ms (baseline ${baselineMs}ms)` };
  return { outcome: "detected" };
}

const signature = (r: RunResult) =>
  JSON.stringify(
    r.cases
      .filter((c) => c.status === "fail" && c.kind !== "timeout")
      .map((c) => JSON.stringify([c.file, c.path, c.kind ?? "exception"]))
      .sort(),
  );

/** Runs the tests with the break in place (`run`), and once more if they failed as they should. */
export async function judge(run: () => Promise<RunResult>, baselineMs: number): Promise<Judgement> {
  const first = await run();
  let o = outcomeOf(first, baselineMs);
  let failures = failuresOf(first);
  let runs = 1;
  if (o.outcome === "detected") {
    const again = await run();
    runs = 2;
    const o2 = outcomeOf(again, baselineMs);
    const f2 = failuresOf(again);
    if (o2.outcome !== "detected")
      o = {
        outcome: o2.outcome === "survived" ? "unstable" : o2.outcome,
        note: `second run: ${o2.note ?? o2.outcome}`,
      };
    else if (signature(first) !== signature(again))
      o = { outcome: "unstable", note: "different tests or failure kinds across the two runs" };
    else if (!failures.some((f) => f.kind === "assertion"))
      o = {
        outcome: "error",
        note:
          "exception without an assertion failure: " +
          failures.find((f) => f.kind === "exception")?.test,
      };
    if (o.outcome !== "detected") failures = f2;
  }
  return { ...o, failures, ms: first.ms, runs };
}
