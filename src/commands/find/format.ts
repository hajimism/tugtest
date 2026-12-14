// Text report and thin-ledger YAML (`--propose`) formatters for `tug find`.
import { basename, dirname } from "node:path";
import { pad, slug, width } from "../../core/text.ts";
import type { CandidateState, FindResult } from "./candidates.ts";

const RANK: Record<CandidateState, number> = {
  unreached: 0,
  survived: 1,
  undetermined: 2,
  detected: 3,
};

const MARK: Record<CandidateState, string> = {
  unreached: "◌ unreached",
  survived: "◍ survived",
  undetermined: "? undetermined",
  detected: "● detected",
};

export function formatFind(r: FindResult): string {
  const lines: string[] = [];
  const counts: Record<CandidateState, number> = {
    unreached: 0,
    survived: 0,
    undetermined: 0,
    detected: 0,
  };
  for (const t of r.targets) {
    lines.push(t.fixes === undefined ? t.in : `${pad(t.in, 48)}${t.fixes} fix commit(s)`);
    const sorted = [...t.candidates].sort(
      (a, b) =>
        RANK[a.state] - RANK[b.state] || Number(b.boundary) - Number(a.boundary) || a.line - b.line,
    );
    for (const c of sorted) {
      counts[c.state]++;
      let detail = "";
      if (c.state === "unreached") detail = "no test reaches this seam";
      else if (c.state === "survived") {
        const by =
          c.reachedBy.slice(0, 3).join(", ") +
          (c.reachedBy.length > 3 ? ` +${c.reachedBy.length - 3} more` : "");
        const surv = c.breaks
          .filter((b) => b.outcome === "survived")
          .map((b) => `${b.doing} passes`);
        detail = `reached by ${by} · ${surv.join("; ")}`;
      } else if (c.state === "undetermined") detail = c.note ?? "";
      else {
        const witness = c.breaks
          .flatMap((b) => b.failures ?? [])
          .find((f) => f.kind === "assertion");
        if (witness) detail = `assertion in ${witness.test}`;
      }
      const location = `${t.in.slice(0, t.in.lastIndexOf("#"))}:${c.line}`;
      detail = detail ? `${location} · ${detail}` : location;
      const head = `  ${pad(MARK[c.state], 16)}`;
      const code = c.code.length > 60 ? `${c.code.slice(0, 57)}…` : c.code;
      if (width(code) <= 30) lines.push(`${head}${pad(code, 32)}${detail}`);
      else lines.push(`${head}${code}`, `${" ".repeat(18)}${detail}`);
    }
    lines.push("");
  }
  for (const f of r.failingFiles)
    lines.push(`! skipped test file that fails without breaks: ${f.file}`);
  const total = r.targets.reduce((n, t) => n + t.candidates.length, 0);
  const elapsed = r.ms < 1000 ? `${r.ms}ms` : `${(r.ms / 1000).toFixed(1)}s`;
  lines.push(
    `${total} candidate(s): ${counts.unreached} unreached, ${counts.survived} survived, ${counts.detected} detected, ${counts.undetermined} undetermined`,
    `${r.testFiles} test file(s), ${r.testRuns} test run(s), ${elapsed}`,
  );
  return lines.join("\n");
}

/**
 * Formats unreached and survived candidates from `tug find` as a ready-to-check thin ledger YAML.
 * Uses `source: impl` so the drafted claims immediately plug into `tug ask` / `tug decide`.
 */
export function formatPropose(r: FindResult, opts: { area?: string } = {}): string {
  const firstFile = r.targets[0]?.in.split("#")[0] ?? "";
  const inferredArea =
    opts.area ??
    (firstFile
      ? slug(
          basename(dirname(firstFile)) === "src" || dirname(firstFile) === "."
            ? basename(firstFile).replace(/\.[^.]+$/, "")
            : basename(dirname(firstFile)),
        )
      : "core");

  const entries: string[] = [];
  const usedKeys = new Set<string>();
  for (const t of r.targets) {
    const [file, symbol] = t.in.split("#") as [string, string];
    const node = slug(basename(file).replace(/\.[^.]+$/, ""));
    const symSlug = slug(symbol);
    const actionable = [...t.candidates]
      .filter((c) => c.state === "survived" || c.state === "unreached")
      .sort(
        (a, b) =>
          RANK[a.state] - RANK[b.state] ||
          Number(b.boundary) - Number(a.boundary) ||
          a.line - b.line,
      );
    for (const c of actionable) {
      let key = `${node}#${symSlug}-l${c.line}`;
      let n = 2;
      while (usedKeys.has(key)) key = `${node}#${symSlug}-l${c.line}-${n++}`;
      usedKeys.add(key);

      const survDoing = c.breaks.find((b) => b.outcome === "survived")?.doing;
      const text =
        c.state === "survived" && survDoing
          ? `Seam at ${file}:${c.line} is exercised (${survDoing} currently passes unnoticed)`
          : `Seam at ${file}:${c.line} is currently unreached by tests`;
      const code = c.uniqueCode ?? c.code;
      const lines = [
        `  ${key}:`,
        `    text: ${JSON.stringify(text)}`,
        "    source: impl",
        "    seams:",
        `      - in: ${t.in}`,
        `        code: ${JSON.stringify(code)}`,
      ];
      if (c.reachedBy.length > 0) {
        lines.push(`    # reached by: ${c.reachedBy.slice(0, 3).join(", ")}`);
      }
      entries.push(lines.join("\n"));
    }
  }

  if (entries.length === 0) {
    return `# All inspected seams were detected; no new claims proposed.\narea: ${inferredArea}\nclaims: {}\n`;
  }

  return [
    "# Drafted by `tug find --propose` (review text & confirm via `tug ask` / `tug decide`).",
    `area: ${inferredArea}`,
    "",
    "claims:",
    entries.join("\n\n"),
    "",
  ].join("\n");
}
