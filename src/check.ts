// tug check: validates the thin ledger (rules 1-4, 6, and 7). Each problem includes a concrete fix.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { locateOrder } from "./breaks.ts";
import {
  activeLedgerDir,
  type Claim,
  LEDGER_DIRS,
  type Ledger,
  ledgerFiles,
  loadLedger,
  mergeLedgers,
  type Problem,
  parseLedger,
  type Seam,
  SOURCE_KINDS,
} from "./ledger.ts";
import { findSymbol, locateCode, parseSource } from "./symbols.ts";

export type CheckResult = { claims: number; ledgers: number; problems: Problem[] };

export class UsageError extends Error {}

const shown = (code: string) =>
  code !== code.trim() || code.includes("\n") ? JSON.stringify(code) : code;

/** Rule 1: every claim has a source of a kind the ledger knows. */
function sources(c: Claim): Problem[] {
  const base = { level: "error" as const, ledger: c.ledger, claim: c.id, code: "E101" };
  if (c.source === undefined)
    return [
      {
        ...base,
        message: "missing source",
        fix: `Add \`source:\` starting with one of: ${SOURCE_KINDS.join(", ")}. Use \`impl\` if inferred from code.`,
      },
    ];
  const kind = c.source.split(/\s+/)[0] as string;
  if (!SOURCE_KINDS.includes(kind))
    return [
      {
        ...base,
        message: `unsupported source kind "${kind}"`,
        fields: { source: c.source },
        fix: `Start \`source:\` with one of: ${SOURCE_KINDS.join(", ")}.`,
      },
    ];
  return [];
}

/** Rule 2: glue and boundary claims name their seams. */
function seamsNamed(c: Claim): Problem[] {
  if ((c.kind !== "glue" && c.kind !== "boundary") || c.seams.length > 0) return [];
  return [
    {
      code: "E102",
      level: "error",
      ledger: c.ledger,
      claim: c.id,
      message: "missing seams",
      fix: "Add `seams:` with `in: <file>#<symbol>` and `code:` (or `order:`), or use `kind: unit`.",
    },
  ];
}

/** Rule 3: every seam resolves uniquely in its symbol (`code` or `order`). */
function seamFound(root: string, c: Claim, j: Seam, texts: Map<string, string | null>): Problem[] {
  const fields: Record<string, string> = { in: j.in };
  if (j.code !== undefined) fields.code = shown(j.code);
  if (j.order !== undefined) fields.order = j.order.join(" -> ");
  const p = (message: string, fix: string, code = "E103", level: Problem["level"] = "error") => [
    { code, level, ledger: c.ledger, claim: c.id, message, fields, fix },
  ];
  if (!texts.has(j.file)) {
    const path = join(root, j.file);
    texts.set(j.file, existsSync(path) ? readFileSync(path, "utf8") : null);
  }
  const text = texts.get(j.file);
  if (text == null)
    return p(
      "file not found",
      "Update `in:` if the file moved, or move the claim to `retired:` if the seam was removed.",
    );
  const parsed = parseSource(j.file, text);
  const found = findSymbol(parsed, j.symbol);
  if (!found.ok) {
    if (found.reason === "unparsable")
      return p("file does not parse", `Fix the syntax error in ${j.file} (${parsed.error}).`);
    if (found.reason === "ambiguous")
      return p("ambiguous symbol", `Qualify \`in:\` with one of: ${found.candidates.join(", ")}.`);
    const near = found.candidates.slice(0, 12).join(", ");
    return p(
      "symbol not found",
      `Update \`in:\` if renamed. Symbols in ${j.file}: ${near}${found.candidates.length > 12 ? ", ..." : ""}.`,
    );
  }
  if (j.order !== undefined) {
    const ord = locateOrder(j.file, text, found.symbol, j.order);
    if (!ord.ok) {
      return p(
        `call "${ord.missing}" not found in declared order`,
        `Verify the call sequence inside ${j.symbol} and update \`order:\`.`,
      );
    }
    if (j.code === undefined) return [];
  }
  if (j.code === undefined) return [];
  const loc = locateCode(text, found.symbol, j.code);
  if (loc.ok) return [];
  const name = j.symbol.split(".").pop();
  if (loc.reason === "repeated")
    return p(
      `seam code is not unique (${loc.count} matches)`,
      `Expand \`code:\` inside ${name} until it matches once.`,
    );
  return p(
    "seam code not found",
    `Update \`code:\` to match the seam inside ${name}, or revise the claim if behavior changed.`,
  );
}

/** Rule 4: claims listing `fakes` must bind them with a `contract` field or a `kind: contract` claim. */
function fakesBound(c: Claim, all: Claim[]): Problem[] {
  if (c.fakes.length === 0) return [];
  if (c.contract !== undefined) return [];
  const contractTargets = new Set(
    all.filter((x) => x.kind === "contract").flatMap((x) => x.against),
  );
  const unbound = c.fakes.filter((f) => !contractTargets.has(f));
  if (unbound.length === 0) return [];
  return [
    {
      code: "E104",
      level: "error",
      ledger: c.ledger,
      claim: c.id,
      message: `fake(s) not bound by a contract: ${unbound.join(", ")}`,
      fields: { fakes: unbound.join(", ") },
      fix: "Add `contract: <path>` on this claim or a `kind: contract` claim listing the fake under `against:`.",
    },
  ];
}

function git(root: string, args: string[]): { ok: boolean; out: string } {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout.toString() };
}

/** The ledger as it was at `ref`, or undefined if there is no such commit. */
export function ledgerAt(root: string, ref: string): Ledger | undefined {
  if (!git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).ok) return undefined;
  const parts: Ledger[] = [];
  for (const dir of LEDGER_DIRS) {
    const files = git(root, ["ls-tree", "--name-only", ref, `${dir}/`])
      .out.split("\n")
      .filter((f) => f.endsWith(".yaml"));
    for (const f of files) parts.push(parseLedger(git(root, ["show", `${ref}:./${f}`]).out, f));
  }
  return mergeLedgers(parts);
}

/** Rule 6: a claim that is gone has a reason in retired. */
function retirements(root: string, now: Ledger, base: string | undefined): Problem[] {
  const out: Problem[] = [];
  const live = new Set(now.claims.map((c) => c.id));
  for (const r of now.retired) {
    const p = { code: "E106", level: "error" as const, ledger: r.ledger, claim: r.id };
    if (r.reason === undefined)
      out.push({
        ...p,
        message: "retired entry is missing a reason",
        fix: "Add `reason:` explaining why the claim was retired.",
      });
    if (r.replacedBy !== undefined && !live.has(r.replacedBy))
      out.push({
        ...p,
        message: `replaced-by target "${r.replacedBy}" does not exist`,
        fix: "Point `replaced-by:` at an existing claim ID in the ledger.",
      });
    if (live.has(r.id))
      out.push({
        ...p,
        message: "claim appears in both `claims` and `retired`",
        fix: "Remove the claim from either `claims` or `retired`.",
      });
  }
  const ref = base ?? "HEAD";
  const then = ledgerAt(root, ref);
  if (then === undefined) {
    if (base !== undefined) throw new UsageError(`--base ${base}: commit not found`);
    out.push({
      code: "W206",
      level: "warning",
      ledger: activeLedgerDir(root),
      message: "no git commit found; skipped checking removed claims",
      fix: "Commit the ledger or pass `--base <ref>` to compare against.",
    });
    return out;
  }
  const retired = new Set(now.retired.map((r) => r.id));
  for (const c of then.claims)
    if (!live.has(c.id) && !retired.has(c.id))
      out.push({
        code: "E106",
        level: "error",
        ledger: c.ledger,
        claim: c.id,
        message: `claim removed without a \`retired\` entry (present at ${ref})`,
        fix: `Add \`${c.id.slice(c.id.indexOf("/") + 1)}:\` with \`reason:\` under \`retired:\`, or restore the claim.`,
      });
  return out;
}

/** Rule 7: decisions.jsonl is append-only and every line is valid JSON. */
function decisionsAppendOnly(root: string, base: string | undefined): Problem[] {
  const out: Problem[] = [];
  const ref = base ?? "HEAD";
  for (const dir of LEDGER_DIRS) {
    const rel = `${dir}/decisions.jsonl`;
    const abs = join(root, rel);
    const hasNow = existsSync(abs);
    const nowText = hasNow ? readFileSync(abs, "utf8") : undefined;
    if (nowText !== undefined) {
      const lines = nowText.split("\n").filter((l) => l.trim() !== "");
      for (const [i, line] of lines.entries()) {
        try {
          const obj = JSON.parse(line) as Record<string, unknown>;
          if (typeof obj.claim !== "string" || typeof obj.answer !== "string") {
            out.push({
              code: "E107",
              level: "error",
              ledger: rel,
              message: `decisions.jsonl line ${i + 1} is missing required fields (claim, answer)`,
              fix: "Record decisions via `tug decide` instead of editing decisions.jsonl by hand.",
            });
          }
        } catch {
          out.push({
            code: "E107",
            level: "error",
            ledger: rel,
            message: `decisions.jsonl line ${i + 1} is not valid JSON`,
            fix: "Restore valid JSONL via git and append new decisions with `tug decide`.",
          });
        }
      }
    }
    const baseRes = git(root, ["show", `${ref}:./${rel}`]);
    if (!baseRes.ok) continue;
    const prevLines = baseRes.out.split("\n").filter((l) => l.trim() !== "");
    if (!hasNow || nowText === undefined) {
      out.push({
        code: "E107",
        level: "error",
        ledger: rel,
        message: `${rel} was deleted since ${ref}`,
        fix: `Restore ${rel}; human decisions are append-only.`,
      });
      continue;
    }
    const curLines = nowText.split("\n").filter((l) => l.trim() !== "");
    const broken =
      curLines.length < prevLines.length || prevLines.some((line, idx) => curLines[idx] !== line);
    if (broken) {
      out.push({
        code: "E107",
        level: "error",
        ledger: rel,
        message: `${rel} had existing entries modified or removed since ${ref}`,
        fix: "Revert edits to previous decision lines; only append new lines via `tug decide`.",
      });
    }
  }
  return out;
}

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
    problems.push(...sources(c), ...seamsNamed(c), ...fakesBound(c, ledger.claims));
    for (const j of c.seams) problems.push(...seamFound(root, c, j, texts));
  }
  problems.push(...retirements(root, ledger, opts.base));
  problems.push(...decisionsAppendOnly(root, opts.base));
  return { claims: ledger.claims.length, ledgers: files.length, problems };
}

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
