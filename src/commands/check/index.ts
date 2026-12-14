import { captureProblem } from "../../ledger/captured.ts";
// `tug check` command orchestration.
import { activeLedgerDir, ledgerFiles, loadLedger } from "../../ledger/schema.ts";
import {
  type CheckResult,
  checkDecisionsAppendOnly,
  checkFakesBound,
  checkRetirements,
  checkSeamFound,
  checkSeamsNamed,
  checkSources,
} from "./rules.ts";

export { formatCheck } from "./format.ts";

export async function check(root: string, opts: { base?: string } = {}): Promise<CheckResult> {
  const ledger = await loadLedger(root);
  const files = ledgerFiles(root);
  const problems = [...ledger.problems];
  if (files.length === 0)
    problems.push({
      code: "E100",
      level: "error",
      ledger: activeLedgerDir(root),
      message: "no ledger found (looked for tug/*.yaml and confidence/*.yaml)",
      fix: "Create tug/<area>.yaml with `area:` and `claims:` (or run `tug find` without a ledger).",
    });
  const texts = new Map<string, string | null>();
  for (const c of ledger.claims) {
    const mismatch = captureProblem(c);
    if (mismatch) problems.push(mismatch);
    problems.push(...checkSources(c), ...checkSeamsNamed(c), ...checkFakesBound(c, ledger.claims));
    for (const j of c.seams) problems.push(...checkSeamFound(root, c, j, texts));
  }
  problems.push(...checkRetirements(root, ledger, opts.base));
  problems.push(...checkDecisionsAppendOnly(root, opts.base));
  return { claims: ledger.claims.length, ledgers: files.length, problems };
}
