// Human-readable output formatter for `tug audit`.
import type { AuditResult } from "./rules.ts";

export function formatAudit(r: AuditResult): string {
  const lines: string[] = [];
  for (const f of r.findings) {
    const loc = `${f.file}${f.line !== undefined ? `:${f.line}` : ""}`;
    const who = f.test ? `${loc} :: ${f.test}` : loc;
    lines.push(`${f.level === "error" ? "✗" : "!"} ${f.code} [${f.rule}] ${who}`);
    lines.push(`  ${f.message}`);
    lines.push(`  fix: ${f.fix}`);
  }
  const errors = r.findings.filter((f) => f.level === "error").length;
  const warnings = r.findings.length - errors;
  if (lines.length) lines.push("");
  lines.push(
    errors || warnings
      ? `audited ${r.filesScanned} test file(s), ${r.testsScanned} test(s): ${errors} error(s), ${warnings} warning(s) (${r.ms}ms)`
      : `audited ${r.filesScanned} test file(s), ${r.testsScanned} test(s): clean (${r.ms}ms)`,
  );
  return lines.join("\n");
}
