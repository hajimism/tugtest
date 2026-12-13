// Reads historical ledger snapshots from Git commits (shared by audit, check, and guard).
import { gitCommitExists, gitTry } from "../infra/git.ts";
import { LEDGER_DIRS, type Ledger, mergeLedgers, parseLedger } from "./schema.ts";

/** The ledger as it was at `ref`, or undefined if there is no such commit. */
export function ledgerAt(root: string, ref: string): Ledger | undefined {
  if (!gitCommitExists(root, ref)) return undefined;
  const parts: Ledger[] = [];
  for (const dir of LEDGER_DIRS) {
    const files = gitTry(root, ["ls-tree", "--name-only", ref, `${dir}/`])
      .out.split("\n")
      .filter((f) => f.endsWith(".yaml"));
    for (const f of files) parts.push(parseLedger(gitTry(root, ["show", `${ref}:./${f}`]).out, f));
  }
  return mergeLedgers(parts);
}
