// Pure onboarding guide generator (`tug guide`) for AGENTS.md, Agent Skills (SKILL.md), and JSON.
import { COMMAND_NAMES, EXIT_CODES, WORKFLOW_STEPS } from "./help.ts";

export type GuideFormat = "agents" | "skill" | "json";

const AGENT_RULES = [
  "For a focused bug fix, preview tug capture --fix HEAD --json. Only improved=true shows a measured gain over a passing parent suite. Review the inverse before using --write.",
  "Always pass `--json` (and `--quiet` for find/prove/guard) when invoking `tug` programmatically.",
  "Never weaken, skip, or delete tests to silence `tug audit` or `tug find`; fix the underlying seam or assertion.",
  "Never hand-edit or delete rows in `tug/decisions.jsonl`; always record human intent via `tug decide`.",
  "Never guess or overfit hidden `TUG_SEED` holdout breaks; fix disclosed breaks reproduced locally by `tug prove`.",
  "Inspect `tug help --json` or `tug <command> --help` instead of guessing flags.",
] as const;

const AGENTS_BODY = `# tugtest (\`tug\`) — Agent Workflow

Use \`tug\` to verify that tests actually notice when seams between parts break.

## Standard Loop

1. **Static gate (<1s)**: \`tug audit --diff main --json\`
   - Fix any \`A1xx\` (test theater) or \`A2xx\` (PR test tampering) errors using each finding's \`fix\` field.
2. **Find unguarded seams (zero config)**: \`tug find --diff main --json --quiet\`
   - Inspect \`unreached\` and \`survived\` candidates (prioritize \`boundary: true\`).
3. **Draft a thin ledger (optional)**: \`tug find --diff main --propose-out tug/<area>.yaml\`
4. **Confirm human intent on \`source: impl\` claims**:
   - Run \`tug ask --json\`, ask the human in plain language, then record via \`tug decide <id> <spec|bug|ignore|rewrite|unsure> --quote "<human words>" --json\`.
5. **Validate & prove**: \`tug check --json && tug prove --json --quiet\`
6. **Ratchet CI gate**: \`tug guard --require-baseline --json --quiet\`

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
