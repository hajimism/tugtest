// `tug prove` command orchestration: delegates to engine/verify and persists .tug/results.json.
import { UsageError } from "../../core/errors.ts";
import type { Proof, RunnerOption } from "../../core/types.ts";
import { verifyClaims } from "../../engine/verify.ts";
import { captureProblem } from "../../ledger/captured.ts";
import { loadLedger, selectClaims } from "../../ledger/schema.ts";
import { saveResults } from "../../ledger/state.ts";

export { formatProof } from "./format.ts";

type ProveCommandOptions = {
  names: string[];
  timeoutMs: number;
  jobs: number;
  runner: RunnerOption;
  keep: boolean;
  log?: (line: string) => void;
};

export async function runProveCommand(root: string, opts: ProveCommandOptions): Promise<Proof> {
  const ledger = await loadLedger(root);
  const broken = ledger.problems.filter((p) => p.code === "E100");
  if (broken.length)
    throw new UsageError(`cannot read ledger (run \`tug check\`): ${broken[0]?.message}`);
  const claims = selectClaims(ledger.claims, opts.names);
  if (typeof claims === "string") throw new UsageError(`no claim matches "${claims}"`);
  for (const claim of claims) {
    const problem = captureProblem(claim);
    if (problem) throw new UsageError(`E108 ${claim.id}: ${problem.message}`);
  }
  const p = await verifyClaims(root, claims, {
    timeoutMs: opts.timeoutMs,
    jobs: opts.jobs,
    runner: opts.runner,
    keep: opts.keep,
    ...(opts.log ? { log: opts.log } : {}),
  });
  saveResults(root, p, claims);
  return p;
}
