// PR diff anti-tampering checks (A201-A204) for `tug audit --diff <ref>`.
import { gitCommitExists, gitTry } from "../../infra/git.ts";
import { TEST_FILE_PATTERN } from "../../infra/test-discovery.ts";
import { ledgerAt } from "../../ledger/git-ledger.ts";
import { loadLedger } from "../../ledger/schema.ts";
import { analyzeTestFile, type FileAnalysis } from "./analyze.ts";
import type { AuditFinding } from "./rules.ts";

// Mark duplicates on either side as ambiguous, including unchanged siblings.
function uniqueCalls(tests: FileAnalysis["tests"]) {
  const calls = new Map<string, string | null>();
  for (const { name, renameKey: key } of tests) {
    if (key) calls.set(key, calls.has(key) ? null : name);
  }
  return calls;
}

export async function auditDiff(
  root: string,
  ref: string,
  analyses: Map<string, FileAnalysis>,
): Promise<AuditFinding[]> {
  if (!gitCommitExists(root, ref)) {
    throw new Error(`--diff ${ref}: commit not found`);
  }
  const findings: AuditFinding[] = [];
  const diffNames = gitTry(root, ["diff", "--name-only", ref]).out.split("\n").filter(Boolean);
  const changedTestFiles = new Set(diffNames.filter((f) => TEST_FILE_PATTERN.test(f)));

  for (const f of changedTestFiles) {
    const baseRes = gitTry(root, ["show", `${ref}:./${f}`]);
    if (!baseRes.ok) continue; // Newly added test file.
    const before = analyzeTestFile(f, baseRes.out);
    const after = analyses.get(f);

    if (!after) {
      for (const t of before.tests) {
        findings.push({
          code: "A201",
          rule: "test-deleted",
          level: "error",
          file: f,
          test: t.name,
          message: `test file deleted (removed "${t.name}")`,
          fix: "Restore the test or verify removal with human review.",
        });
      }
      continue;
    }

    const afterByName = new Map(after.tests.map((t) => [t.name, t]));
    const oldCalls = uniqueCalls(before.tests),
      newCalls = uniqueCalls(after.tests);
    const oldNames = new Set(before.tests.map((t) => t.name));
    for (const prev of before.tests) {
      const cur = afterByName.get(prev.name);
      if (!cur) {
        const key = prev.renameKey;
        const renamed = key && oldCalls.get(key) === prev.name && newCalls.get(key);
        if (renamed && !oldNames.has(renamed)) continue;
        findings.push({
          code: "A201",
          rule: "test-deleted",
          level: "error",
          file: f,
          test: prev.name,
          message: `test removed since ${ref}`,
          fix: "Check for a rename with other edits, or restore the missing test.",
        });
        continue;
      }
      if (!prev.skipped && cur.skipped) {
        findings.push({
          code: "A202",
          rule: "test-skipped",
          level: "error",
          file: f,
          line: cur.line,
          test: cur.name,
          message: `test became skipped (${cur.skipKind ?? "skip"}) since ${ref}`,
          fix: "Re-enable the test and fix the underlying behavior.",
        });
      }
      const prevTotal = prev.strongAssertions + prev.weakAssertions;
      const curTotal = cur.strongAssertions + cur.weakAssertions;
      if (!prev.skipped && (cur.strongAssertions < prev.strongAssertions || curTotal < prevTotal)) {
        findings.push({
          code: "A203",
          rule: "assertion-weakened",
          level: "error",
          file: f,
          line: cur.line,
          test: cur.name,
          message: `assertions weakened since ${ref} (strong ${prev.strongAssertions} -> ${cur.strongAssertions}, total ${prevTotal} -> ${curTotal})`,
          fix: "Keep assertion strength at or above the base branch.",
        });
      }
    }
  }

  // Ledger weakening (`generate: false` added or claim deleted without `retired` reason).
  const baseLedger = ledgerAt(root, ref);
  if (baseLedger && baseLedger.claims.length > 0) {
    const curLedger = await loadLedger(root);
    const curClaims = new Map(curLedger.claims.map((c) => [c.id, c]));
    const curRetired = new Map(curLedger.retired.map((r) => [r.id, r]));
    for (const prev of baseLedger.claims) {
      const cur = curClaims.get(prev.id);
      if (!cur) {
        if (!curRetired.get(prev.id)?.reason) {
          findings.push({
            code: "A204",
            rule: "ledger-weakened",
            level: "error",
            file: prev.ledger,
            test: prev.id,
            message: `claim "${prev.id}" removed without a retired reason since ${ref}`,
            fix: "Add a `retired:` entry with a `reason:` or restore the claim.",
          });
        }
        continue;
      }
      const prevDisabled = prev.seams.filter((s) => !s.generate).length;
      const curDisabled = cur.seams.filter((s) => !s.generate).length;
      if (curDisabled > prevDisabled) {
        findings.push({
          code: "A204",
          rule: "ledger-weakened",
          level: "error",
          file: cur.ledger,
          test: cur.id,
          message: `claim "${cur.id}" added \`generate: false\` since ${ref}`,
          fix: "Do not disable generated seam breaks to make verification pass.",
        });
      }
    }
  }

  return findings;
}
