// Human-readable output formatter for `tug prove`.
import { pad, truncateLine, width } from "../../core/text.ts";
import { MARK, type Proof } from "../../core/types.ts";

export function formatProof(p: Proof): string {
  const w = Math.max(0, ...p.claims.map((c) => width(c.id))) + 2;
  const indent = " ".repeat(w + 3);
  const lines: string[] = [];
  for (const c of p.claims) {
    const breaks = c.joins.flatMap((j) => j.breaks).filter((b) => b.outcome !== "invalid");
    const detected = breaks.filter((b) => b.outcome === "detected").length;
    let detail: string;
    const more: string[] = [];
    if (c.state === "untested") detail = "untested (no test files found)";
    else if (c.state === "unreached")
      detail = `unreached: ${c.joins
        .filter((j) => !j.reached)
        .map((j) => j.in)
        .join(", ")}`;
    else if (c.state === "held") detail = `detected ${detected}/${breaks.length}`;
    else if (c.state === "survived") {
      const surv = breaks.filter((b) => b.outcome === "survived");
      detail = `survived ${surv.length}/${breaks.length}`;
      for (const b of surv)
        more.push(
          `"${truncateLine(b.replaces)}" -> "${truncateLine(b.with) || "(deleted)"}" survived (${b.doing})`,
        );
    } else {
      detail = c.reason ?? "undetermined";
      for (const f of c.failing ?? []) more.push(`failing test: ${f.test}`);
      for (const b of breaks.filter((x) => x.outcome !== "detected" && x.outcome !== "survived"))
        more.push(
          `${b.outcome}: "${truncateLine(b.replaces)}" -> "${truncateLine(b.with) || "(deleted)"}" ${b.note ?? ""}`.trimEnd(),
        );
    }
    lines.push(`${pad(c.id, w)}${MARK[c.state]}  ${detail}`);
    for (const m of more) lines.push(`${indent}${m}`);
  }
  const s = Math.round(p.ms / 1000);
  lines.push("", `${p.claims.length} claim(s), ${p.testRuns} test run(s), ${s}s`);
  return lines.join("\n");
}
