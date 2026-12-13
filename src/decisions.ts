// tug ask & tug decide: counterfactual human intent loop.
//
// Only asks about claims whose source is `impl` (inferred from code) and have no recorded decision
// matching their current text hash. Prioritizes seams that silently survived breaking so humans
// evaluate concrete failure impact rather than rubber-stamping code.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { UsageError } from "./check.ts";
import { activeLedgerDir, type Claim, LEDGER_DIRS, loadLedger } from "./ledger.ts";
import { sha256 } from "./prove.ts";
import { readResults } from "./results.ts";
import { findSymbol, locateCode, parseSource } from "./symbols.ts";

export const DECISION_ANSWERS = ["spec", "bug", "ignore", "rewrite", "unsure"] as const;
export type DecisionAnswer = (typeof DECISION_ANSWERS)[number];

export type DecisionRecord = {
  claim: string;
  text: string;
  question: string;
  answer: DecisionAnswer;
  quote: string;
  rewriteText?: string;
  by: string;
  via: "agent" | "human";
  at: string;
};

export type AskOption = {
  answer: Exclude<DecisionAnswer, "rewrite">;
  label: string;
  effect: string;
};

export type AskQuestion = {
  id: string;
  claim: string;
  kind: Claim["kind"];
  text: string;
  textHash: string;
  questionHash: string;
  seam?: { in: string; code: string; file: string; line?: number; snippet?: string };
  counterfactual: string;
  owner?: string;
  options: AskOption[];
};

export function readDecisions(root: string): DecisionRecord[] {
  const out: DecisionRecord[] = [];
  for (const dir of LEDGER_DIRS) {
    const f = join(root, dir, "decisions.jsonl");
    if (!existsSync(f)) continue;
    for (const line of readFileSync(f, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line) as DecisionRecord);
      } catch {}
    }
  }
  return out;
}

function git(root: string, args: string[]): string | undefined {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return r.exitCode === 0 ? r.stdout.toString().trim() : undefined;
}

function blameAuthor(root: string, file: string, line: number): string | undefined {
  const out = git(root, ["blame", "-L", `${line},${line}`, "--porcelain", "--", file]);
  if (!out) return undefined;
  const m = /^author (.+)$/m.exec(out);
  return m?.[1]?.trim();
}

function snippetAt(
  root: string,
  file: string,
  symbol: string,
  code: string | undefined,
): { line?: number; snippet?: string } {
  const abs = join(root, file);
  if (!existsSync(abs)) return {};
  const text = readFileSync(abs, "utf8");
  const s = findSymbol(parseSource(file, text), symbol);
  if (!s.ok) return {};
  const loc = code ? locateCode(text, s.symbol, code) : undefined;
  const offset = loc?.ok ? loc.start : s.symbol.start;
  const lines = text.split("\n");
  const lineNum = text.slice(0, offset).split("\n").length;
  const from = Math.max(0, lineNum - 3);
  const to = Math.min(lines.length, lineNum + 2);
  const snippet = lines
    .slice(from, to)
    .map(
      (l, idx) =>
        `${from + idx + 1 === lineNum ? ">" : " "} ${String(from + idx + 1).padStart(4)} | ${l}`,
    )
    .join("\n");
  return { line: lineNum, snippet };
}

const KIND_PRIORITY: Record<Claim["kind"], number> = {
  boundary: 0,
  glue: 1,
  contract: 2,
  unit: 3,
};

const OPTIONS: AskOption[] = [
  { answer: "spec", label: "Yes, this is required behavior", effect: "lock it with a test" },
  {
    answer: "bug",
    label: "No, current implementation is buggy",
    effect: "record as defect to fix",
  },
  { answer: "ignore", label: "Unimportant seam", effect: "intentionally do not guard it" },
  { answer: "unsure", label: "Unsure", effect: "draft a question for the code owner" },
];

export async function askQuestions(
  root: string,
  opts: { limit?: number } = {},
): Promise<AskQuestion[]> {
  const limit = opts.limit ?? 5;
  const ledger = await loadLedger(root);
  const decisions = readDecisions(root);
  const saved = readResults(root).claims;

  const decided = new Map<string, DecisionRecord>();
  for (const d of decisions) decided.set(`${d.claim}\0${d.text}`, d);

  const candidates: { claim: Claim; stateRank: number; survivedDoing?: string }[] = [];
  for (const c of ledger.claims) {
    if (c.source?.split(/\s+/)[0] !== "impl") continue;
    const text = c.text ?? c.id;
    const textHash = sha256(text);
    if (decided.has(`${c.id}\0${textHash}`)) continue;

    const r = saved[c.id];
    const state = r?.state;
    const stateRank =
      state === "survived" ? 0 : state === "unreached" ? 1 : state === "untested" ? 2 : 3;
    const survivedBreak = r?.result.joins
      .flatMap((j) => j.breaks)
      .find((b) => b.outcome === "survived");
    candidates.push({
      claim: c,
      stateRank,
      ...(survivedBreak ? { survivedDoing: survivedBreak.doing } : {}),
    });
  }

  candidates.sort(
    (a, b) =>
      a.stateRank - b.stateRank ||
      KIND_PRIORITY[a.claim.kind] - KIND_PRIORITY[b.claim.kind] ||
      a.claim.id.localeCompare(b.claim.id),
  );

  return candidates.slice(0, limit).map(({ claim, survivedDoing }) => {
    const text = claim.text ?? claim.id;
    const textHash = sha256(text);
    const firstSeam = claim.seams[0];
    const ctx = firstSeam ? snippetAt(root, firstSeam.file, firstSeam.symbol, firstSeam.code) : {};
    const owner =
      firstSeam && ctx.line !== undefined ? blameAuthor(root, firstSeam.file, ctx.line) : undefined;
    const codeShown =
      firstSeam?.code ?? (firstSeam?.order ? `order: ${firstSeam.order.join(" -> ")}` : "");
    const counterfactual = survivedDoing
      ? `Breaking "${codeShown}" (${survivedDoing}) left all tests green. If this behavior silently stopped working, would that be a bug?`
      : `No documented spec backs "${text}". If breaking "${codeShown || claim.id}" went unnoticed by tests, would that be a bug?`;
    const questionHash = sha256(`${claim.id}\0${textHash}\0${counterfactual}`);
    const id = `q-${questionHash.slice("sha256:".length, "sha256:".length + 8)}`;
    return {
      id,
      claim: claim.id,
      kind: claim.kind,
      text,
      textHash,
      questionHash,
      ...(firstSeam
        ? {
            seam: {
              in: firstSeam.in,
              code: codeShown,
              file: firstSeam.file,
              ...(ctx.line !== undefined ? { line: ctx.line } : {}),
              ...(ctx.snippet !== undefined ? { snippet: ctx.snippet } : {}),
            },
          }
        : {}),
      counterfactual,
      ...(owner ? { owner } : {}),
      options: OPTIONS,
    };
  });
}

export function formatAskChat(questions: AskQuestion[]): string {
  if (questions.length === 0) return "No undecided `source: impl` claims need human confirmation.";
  const lines: string[] = [
    `Please confirm (${questions.length} item${questions.length === 1 ? "" : "s"}). Reply with the option number and your wording:`,
    "",
  ];
  for (const [i, q] of questions.entries()) {
    lines.push(`**${i + 1}. [${q.id}] ${q.text}** (${q.claim})`);
    lines.push(q.counterfactual);
    if (q.seam?.snippet) {
      lines.push("", "```ts", `// ${q.seam.in}`, q.seam.snippet, "```");
    }
    if (q.owner) lines.push(`Likely owner (git blame): ${q.owner}`);
    lines.push("");
    for (const [j, opt] of q.options.entries()) {
      lines.push(`  ${j + 1}. ${opt.label} (${opt.effect})`);
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

export async function recordDecision(
  root: string,
  opts: {
    target: string;
    answer: string;
    quote: string;
    rewriteText?: string;
    by?: string;
    via?: "agent" | "human";
  },
): Promise<{ file: string; record: DecisionRecord }> {
  if (!DECISION_ANSWERS.includes(opts.answer as DecisionAnswer)) {
    throw new UsageError(
      `invalid answer "${opts.answer}": use one of ${DECISION_ANSWERS.join(", ")}`,
    );
  }
  const quote = opts.quote.trim();
  if (quote === "") {
    throw new UsageError("--quote is required and must contain the human's verbatim reply");
  }
  if (opts.answer === "rewrite" && (!opts.rewriteText || opts.rewriteText.trim() === "")) {
    throw new UsageError("--text is required when answer is `rewrite`");
  }

  const questions = await askQuestions(root, { limit: 1000 });
  const ledger = await loadLedger(root);
  const byQuestion = questions.find((q) => q.id === opts.target);
  const byClaim =
    byQuestion ??
    questions.find((q) => q.claim === opts.target || q.claim.endsWith(`/${opts.target}`));
  const claimObj = ledger.claims.find(
    (c) => c.id === (byClaim?.claim ?? opts.target) || c.id.endsWith(`/${opts.target}`),
  );
  if (!claimObj) throw new UsageError(`no claim or question matches "${opts.target}"`);

  const text = claimObj.text ?? claimObj.id;
  const textHash = byClaim?.textHash ?? sha256(text);
  const questionHash = byClaim?.questionHash ?? sha256(`${claimObj.id}\0${textHash}\0direct`);
  const by = opts.by ?? git(root, ["config", "user.name"]) ?? process.env.USER ?? "unknown";

  const record: DecisionRecord = {
    claim: claimObj.id,
    text: textHash,
    question: questionHash,
    answer: opts.answer as DecisionAnswer,
    quote,
    ...(opts.rewriteText ? { rewriteText: opts.rewriteText.trim() } : {}),
    by,
    via: opts.via ?? "agent",
    at: new Date().toISOString(),
  };

  const rel = `${activeLedgerDir(root)}/decisions.jsonl`;
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  appendFileSync(abs, `${JSON.stringify(record)}\n`);
  return { file: rel, record };
}
