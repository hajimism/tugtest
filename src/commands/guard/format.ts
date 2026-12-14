// Terminal and Markdown PR comment formatters for `tug guard`.
import { oneLine, pad, width } from "../../core/text.ts";
import { MARK } from "../../core/types.ts";
import type { GuardReport } from "./ratchet.ts";

export function formatGuard(r: GuardReport): string {
  const lines: string[] = [];
  if (r.baselineMissing) {
    lines.push("ERROR: baseline is missing (--require-baseline failed closed).", "");
  } else {
    lines.push(
      r.baseline === null
        ? "No baseline found. Save a successful result to establish a baseline."
        : `Confidence delta (baseline: ${r.baseline}${r.base ? `, ledger base: ${r.base}` : ""})`,
      "",
    );
  }
  const { verified, reused, oldest, reasons } = r.reuse;
  lines.push(
    `${verified} checked now · ${reused} reused · ${r.testRuns} test run(s)${oldest ? ` · oldest reused ${oldest}` : ""}`,
  );
  if (Object.keys(reasons).length)
    lines.push(
      Object.entries(reasons)
        .map(([k, n]) => `${k} ${n}`)
        .join(" · "),
      "",
    );
  const w = Math.max(0, ...r.changes.map((c) => width(c.id))) + 2;
  const sign = {
    regressed: "-",
    removed: "-",
    improved: "+",
    redone: "~",
    new: "+",
    unchanged: " ",
  };
  const shown = r.changes.filter((c) => c.change !== "unchanged" && c.change !== "new");
  for (const c of shown) {
    const from = c.from ? MARK[c.from] : "";
    const to = c.to ? MARK[c.to] : "";
    const move =
      c.change === "removed"
        ? `${from} -> removed`
        : c.change === "redone"
          ? `↻ redone -> ${to}`
          : `${from} -> ${to}`;
    lines.push(
      `  ${sign[c.change]} ${pad(c.id, w)}${pad(move, 18)}${c.reasons.length ? "REGRESSION" : ""}`.trimEnd(),
    );
    for (const why of c.reasons) lines.push(`      ${why}`);
    if (c.replay) {
      const { target, tests, previousWitnesses } = c.replay;
      lines.push(`      ${target} · ${tests.join(", ")}`);
      if (previousWitnesses.length)
        lines.push(`      Previously caught by: ${previousWitnesses.join(", ")}`);
      lines.push(`      Recheck with tug prove ${c.id}`);
    }
  }
  if (shown.length === 0) lines.push("  no changes");
  const added = r.changes.filter((c) => c.change === "new");
  if (added.length) {
    lines.push("", "New claims");
    for (const c of added) lines.push(`  ${pad(c.id, w)}${c.to ? MARK[c.to] : ""}`);
  }
  const blocking = new Set(r.changes.filter((c) => c.change === "regressed").map((c) => c.id));
  const waiting = Object.entries(r.result.claims).filter(
    ([id, c]) => c.state !== "held" && !blocking.has(id),
  );
  if (waiting.length) {
    lines.push("", "Unheld claims (informational)");
    for (const [id, c] of waiting)
      lines.push(`  ${pad(id, w)}${MARK[c.state]}  ${c.result.reason ?? ""}`.trimEnd());
  }
  if (r.witnessLosses.length) {
    lines.push("", "Review · historical edits still detected by a different set of tests");
    for (const { id, lost, current } of r.witnessLosses)
      lines.push(
        `  ${id}`,
        `    No longer failed: ${lost.join(", ")}`,
        `    Now failing: ${current.join(", ")}`,
      );
    lines.push(
      "Check for renamed tests or lost assertions. Try capture --split at the fix for compound edits.",
    );
  }
  if (r.adapted.length) {
    lines.push("", "Historical edits matched after source changes");
    for (const entry of r.adapted) lines.push(`  ${entry.id} · ${entry.mode}`);
  }
  if (r.ledgerChanged.length) {
    lines.push("", "Ledger files modified in this PR (review required)");
    for (const f of r.ledgerChanged) lines.push(`  ${f}`);
  }
  if (r.disclosed.length) {
    lines.push("", "Disclosed holdout breaks that survived (reproduce locally with `tug prove`)");
    for (const d of r.disclosed)
      lines.push(`  ${pad(d.claim, w)}${d.in}  "${oneLine(d.code)}": ${d.doing} passes`);
  }
  if (!r.result.seeded) lines.push("", "TUG_SEED not set; holdout breaks were skipped.");
  const regressed = r.changes.filter(
    (c) => c.change === "regressed" || c.change === "removed",
  ).length;
  lines.push(
    "",
    r.baselineMissing
      ? "Blocking CI: required baseline is missing."
      : regressed
        ? `${regressed} regression(s). Blocking CI.`
        : r.witnessLosses.length
          ? "No blocking regressions. Review changed test evidence above."
          : "No regressions.",
  );
  return lines.join("\n");
}

export const formatComment = (r: GuardReport): string =>
  `### tugtest guard\n\n\`\`\`\n${formatGuard(r)}\n\`\`\`\n`;
