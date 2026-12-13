// `tug audit` command orchestration: whole-repo static audit + optional PR diff anti-tampering.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { testFiles } from "../../infra/test-discovery.ts";
import { analyzeTestFile, type FileAnalysis } from "./analyze.ts";
import { auditDiff } from "./diff.ts";
import { type AuditFinding, type AuditResult, findingsForFile } from "./rules.ts";

export { formatAudit } from "./format.ts";

export async function audit(
  root: string,
  opts: { diff?: string; strict?: boolean } = {},
): Promise<AuditResult> {
  const t0 = performance.now();
  const findings: AuditFinding[] = [];
  const files = testFiles(root);
  const analyses = new Map<string, FileAnalysis>();
  let testsScanned = 0;

  for (const f of files) {
    const abs = join(root, f);
    if (!existsSync(abs)) continue;
    const text = readFileSync(abs, "utf8");
    const a = analyzeTestFile(f, text);
    analyses.set(f, a);
    testsScanned += a.tests.length;
    findings.push(...findingsForFile(a, Boolean(opts.strict)));
  }

  if (opts.diff !== undefined) {
    findings.push(...(await auditDiff(root, opts.diff, analyses)));
  }

  return {
    version: 1,
    ok: !findings.some((f) => f.level === "error"),
    ...(opts.diff !== undefined ? { diff: opts.diff } : {}),
    filesScanned: files.length,
    testsScanned,
    findings,
    ms: Math.round(performance.now() - t0),
  };
}
