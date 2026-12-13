// Chat-oriented formatter for `tug ask` counterfactual questions.
import type { DecisionAnswer } from "../../ledger/decisions-store.ts";
import type { Claim } from "../../ledger/schema.ts";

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
