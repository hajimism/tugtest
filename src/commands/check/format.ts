// Human-readable output formatter for `tug check`.
import type { CheckResult } from "./rules.ts";

export function formatCheck(r: CheckResult): string {
  const lines: string[] = [];
  for (const p of r.problems) {
    lines.push(`${p.level === "error" ? "✗" : "!"} ${p.code} ${p.claim ?? p.ledger}: ${p.message}`);
    const fields = Object.entries(p.fields ?? {});
    const w = Math.max(0, ...fields.map(([k]) => k.length)) + 1;
    for (const [k, v] of fields) lines.push(`  ${`${k}:`.padEnd(w + 1)}${v}`);
    lines.push(`  fix: ${p.fix}`);
  }
  const errors = r.problems.filter((p) => p.level === "error").length;
  const warnings = r.problems.length - errors;
  if (lines.length) lines.push("");
  lines.push(
    errors || warnings
      ? `${r.claims} claim(s): ${errors} error(s), ${warnings} warning(s)`
      : `${r.claims} claim(s), no problems`,
  );
  return lines.join("\n");
}
