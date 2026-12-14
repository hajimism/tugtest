// Pure onboarding guide generator (`tug guide`) for AGENTS.md, Agent Skills (SKILL.md), and JSON.
import { COMMAND_NAMES, EXIT_CODES, WORKFLOW_STEPS } from "./help.ts";

export type GuideFormat = "agents" | "skill" | "json";

const AGENT_RULES = [
  "For a focused bug fix, preview tug capture --fix HEAD --json. Only improved=true shows a measured gain over a passing parent suite. Review the inverse before using --write.",
  "If splitCount > 1, run tug capture --fix HEAD --target <file#symbol> --tests <file> --split --json before saving. Check each edits[] entry against the intended behavior. If one survives, add a focused test, update the fix commit and retry. Save with --split --write only after review.",
  "For guard failures inspect changes[].replay and previousWitnesses, then run tug prove <id>. Inspect witnessLosses even on exit 0. Check whether a test was renamed or stopped detecting part of a fix. Do not retire a claim just to clear CI.",
  "Always pass `--json` (and `--quiet` for find/prove/guard) when invoking `tug` programmatically.",
  "Never weaken, skip, or delete tests to silence `tug audit` or `tug find`; fix the underlying seam or assertion.",
  "Never hand-edit or delete rows in `tug/decisions.jsonl`; always record human intent via `tug decide`.",
  "Never guess or overfit hidden `TUG_SEED` holdout breaks; fix disclosed breaks reproduced locally by `tug prove`.",
  "Inspect `tug help --json` or `tug <command> --help` instead of guessing flags.",
] as const;

const AGENTS_BODY = `# tugtest (\`tug\`) — Agent Workflow

Use \`tug\` to verify that tests actually notice when seams between parts break.

## Choose a task

${WORKFLOW_STEPS.map(({ task, command, purpose }) => `- **${task}** · \`${command}\` — ${purpose}`).join("\n")}

## Rules

${AGENT_RULES.map((r) => `- ${r}`).join("\n")}

## Exit Codes

${Object.entries(EXIT_CODES)
  .map(([code, desc]) => `- \`${code}\`: ${desc}`)
  .join("\n")}
`;

const SKILL_FRONTMATTER = `---
name: tugtest
description: Verify that TypeScript tests actually notice broken seams using the tug CLI (audit, find, capture, prove, guard, ask, decide, check). Use before opening a PR, after AI-generated test edits, when reviewing test quality, or when closing coverage/seam gaps.
---

`;

export function formatGuide(format: GuideFormat): string {
  if (format === "skill") return SKILL_FRONTMATTER + AGENTS_BODY;
  if (format === "json") {
    return JSON.stringify(
      {
        version: 1,
        workflow: WORKFLOW_STEPS,
        rules: AGENT_RULES,
        exitCodes: EXIT_CODES,
        commands: COMMAND_NAMES,
      },
      null,
      2,
    );
  }
  return AGENTS_BODY;
}
