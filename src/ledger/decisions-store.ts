// Append-only storage for human intent decisions (tug/decisions.jsonl).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { activeLedgerDir, LEDGER_DIRS } from "./schema.ts";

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

export function appendDecision(root: string, record: DecisionRecord): string {
  const rel = `${activeLedgerDir(root)}/decisions.jsonl`;
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  appendFileSync(abs, `${JSON.stringify(record)}\n`);
  return rel;
}
