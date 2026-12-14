import { captureHelp } from "./capture-help.ts";
// Single source of truth for CLI help, subcommand specs, workflow, and `tug help --json`.
export type CommandName =
  | "audit"
  | "capture"
  | "find"
  | "prove"
  | "guard"
  | "ask"
  | "decide"
  | "check"
  | "guide"
  | "help";

type OptionSpec = { flag: string; description: string };

type CommandSpec = {
  usage: string;
  summary: string;
  examples: string[];
  options: OptionSpec[];
  exitCodes: Record<string, string>;
  jsonKeys?: string[];
};

export const EXIT_CODES: Record<string, string> = {
  "0": "passed / all targeted claims held / help printed",
  "1": "findings detected, unheld claims, or CI ratchet regression",
  "2": "usage error, unknown command, or invalid arguments",
};

export const WORKFLOW_STEPS = [
  {
    step: 1,
    command: "tug audit --diff main --json",
    purpose: "Catch test theater and PR test tampering statically (<1s)",
  },
  {
    step: 2,
    command: "tug find --diff main --json --quiet",
    purpose: "Break changed seams with zero config to find unreached or survived gaps",
  },
  {
    step: 3,
    command: "tug find --diff main --propose-out tug/feature.yaml",
    purpose: "Draft a thin ledger for surviving/unreached seams",
  },
  {
    step: 4,
    command: "tug ask --json && tug decide <id> <spec|bug|ignore|rewrite|unsure> --quote '...'",
    purpose: "Resolve ambiguous `source: impl` claims with explicit human intent",
  },
  {
    step: 5,
    command: "tug check --json && tug prove --json --quiet",
    purpose: "Validate ledger integrity and prove every claim with 2-run confirmation",
  },
  {
    step: 6,
    command: "tug guard --require-baseline --json --quiet",
    purpose: "Enforce per-claim CI ratchet and holdout breaks (TUG_SEED)",
  },
] as const;

const COMMANDS_SPEC: Record<CommandName, CommandSpec> = {
  audit: {
    usage: "tug audit [--diff <ref>] [--strict] [--json]",
    summary:
      "Fast (<1s) static test-integrity & PR diff anti-tampering gate (A101-A106, A201-A204)",
    examples: ["tug audit", "tug audit --diff origin/main --json", "tug audit --strict --json"],
    options: [
      { flag: "--diff <ref>", description: "Compare tests and ledger against git ref (A201-A204)" },
      { flag: "--strict", description: "Treat A101/A102/A105 warnings as errors (exit 1)" },
      { flag: "--json", description: "Emit AuditResult v1 JSON on stdout" },
    ],
    exitCodes: { "0": "no error findings", "1": "error findings detected", "2": "usage error" },
    jsonKeys: ["version", "ok", "filesScanned", "testsScanned", "findings[]", "ms"],
  },
  capture: captureHelp,
  find: {
    usage:
      "tug find (<file>#<symbol>... | --diff <ref> | --hotspots) [--tests <path|glob>] [--runner <mode>] [--propose] [--propose-out <file>] [--jobs <n>] [--quiet] [--json]",
    summary: "Break seams without a ledger and report unreached or survived candidates",
    examples: [
      "tug find --diff main --json --quiet",
      "tug find src/pricing.ts#applyCoupon --tests tests/order.test.ts --json",
      "tug find --hotspots --top 5 --propose-out tug/hotspots.yaml",
    ],
    options: [
      { flag: "--diff <ref>", description: "Target only seams on lines changed since git ref" },
      { flag: "--hotspots", description: "Rank and test functions most touched by fix commits" },
      {
        flag: "--tests <path|glob>",
        description: "Narrow test files scanned for reach (repeatable)",
      },
      { flag: "--runner <mode>", description: "auto | bun | vitest | jest | playwright" },
      { flag: "--propose", description: "Print a thin tug/*.yaml draft covering gaps" },
      { flag: "--propose-out <file>", description: "Write proposed thin ledger YAML to file" },
      { flag: "--area <name>", description: "Area name used in --propose output" },
      { flag: "--jobs <n>", description: "Parallel worker copies (default: min(4, CPUs))" },
      { flag: "--timeout <dur>", description: "Per-run timeout e.g. 120s, 500ms, 2m" },
      { flag: "-q, --quiet", description: "Suppress progress lines on stderr" },
      { flag: "--json", description: "Emit FindResult v1 JSON on stdout" },
    ],
    exitCodes: { "0": "scan completed", "2": "usage error or invalid target" },
    jsonKeys: ["version", "dirty", "ms", "testFiles", "testRuns", "failingFiles[]", "targets[]"],
  },
  prove: {
    usage:
      "tug prove [<claim>...] [--runner <mode>] [--jobs <n>] [--timeout <dur>] [--keep] [--quiet] [--json]",
    summary: "Prove claims in tug/*.yaml with reach probes, seam breaks, and 2-run confirmation",
    examples: [
      "tug prove --json --quiet",
      "tug prove pricing/coupon#vip-override --json",
      "tug prove --runner vitest --jobs 4",
    ],
    options: [
      { flag: "<claim>...", description: "Optional claim IDs to prove (proves all if omitted)" },
      { flag: "--runner <mode>", description: "auto | bun | vitest | jest | playwright" },
      { flag: "--jobs <n>", description: "Parallel worker copies" },
      { flag: "--timeout <dur>", description: "Per-run timeout (default: 120s)" },
      { flag: "--keep", description: "Keep isolated worktree copy for debugging" },
      { flag: "-q, --quiet", description: "Suppress progress lines on stderr" },
      { flag: "--json", description: "Emit Proof v1 JSON on stdout" },
    ],
    exitCodes: {
      "0": "all targeted claims held",
      "1": "one or more claims not held",
      "2": "usage error",
    },
    jsonKeys: ["version", "dirty", "ms", "testRuns", "claims[]"],
  },
  guard: {
    usage:
      "tug guard [--base <ref>] [--baseline <file>] [--out <file>] [--require-baseline] [--incremental <context>] [--all] [--runner <mode>] [--jobs <n>] [--comment <file>] [--quiet] [--json]",
    summary: "Ratchet CI gate: stop only when won confidence is lost, plus TUG_SEED holdouts",
    examples: [
      "tug guard --json --quiet",
      "TUG_SEED=$SECRET tug guard --require-baseline --comment .tug/comment.md --json",
    ],
    options: [
      { flag: "--base <ref>", description: "Git ref for retired-claim comparison" },
      {
        flag: "--baseline <file>",
        description: "Baseline file path (default: .tug/baseline.json)",
      },
      { flag: "--out <file>", description: "Guard output file path (default: .tug/guard.json)" },
      { flag: "--require-baseline", description: "Fail closed if baseline file does not exist" },
      {
        flag: "--incremental <context>",
        description:
          "Extend 24h reuse to captured defects in static Bun suites. Change the key when external inputs change.",
      },
      { flag: "--all", description: "Re-prove all claims instead of carrying unchanged ones" },
      {
        flag: "--comment <file>",
        description: "Write PR comment Markdown disclosing failed holdouts",
      },
      { flag: "--runner <mode>", description: "auto | bun | vitest | jest | playwright" },
      { flag: "--jobs <n>", description: "Parallel worker copies" },
      { flag: "-q, --quiet", description: "Suppress progress lines on stderr" },
      {
        flag: "--json",
        description: "Emit GuardReport v1 JSON on stdout (never leaks raw holdouts)",
      },
    ],
    exitCodes: {
      "0": "no regression",
      "1": "regression or missing required baseline",
      "2": "usage error",
    },
    jsonKeys: [
      "version",
      "ok",
      "baseline",
      "ledgerChanged[]",
      "changes[]",
      "disclosed[]",
      "reuse",
      "testRuns",
      "ms",
    ],
  },
  ask: {
    usage: "tug ask [--format chat|json] [--limit <n>] [--json]",
    summary: "Generate counterfactual human-intent questions for undecided `source: impl` claims",
    examples: ["tug ask", "tug ask --json --limit 5"],
    options: [
      { flag: "--format <chat|json>", description: "Output format (default: chat)" },
      { flag: "--limit <n>", description: "Max questions returned (default: 5)" },
      { flag: "--json", description: "Shorthand for --format json (AskReport v1)" },
    ],
    exitCodes: { "0": "questions generated", "2": "usage error" },
    jsonKeys: ["version", "questions[]"],
  },
  decide: {
    usage:
      'tug decide <question|claim> <spec|bug|ignore|rewrite|unsure> --quote "<words>" [--text "<new>"] [--by <name>] [--via agent|human] [--json]',
    summary: "Append a human intent decision to append-only tug/decisions.jsonl",
    examples: [
      'tug decide q-1234 spec --quote "Required by customer SLA" --json',
      'tug decide area/fn#claim ignore --quote "Legacy telemetry only" --via human',
    ],
    options: [
      { flag: "--quote <words>", description: "Human quote justifying the decision" },
      { flag: "--text <new>", description: "Updated claim text when answer is `rewrite`" },
      { flag: "--by <name>", description: "Decision author (defaults to git user.name)" },
      { flag: "--via <agent|human>", description: "Who recorded the decision (default: agent)" },
      { flag: "--json", description: "Emit DecisionWrite v1 JSON on stdout" },
    ],
    exitCodes: { "0": "decision appended", "2": "usage error or unknown claim/question" },
    jsonKeys: ["version", "file", "record"],
  },
  check: {
    usage: "tug check [--base <ref>] [--json]",
    summary: "Validate thin ledger integrity (rules 1-4, 6, 7 including fakes & decisions.jsonl)",
    examples: ["tug check", "tug check --base origin/main --json"],
    options: [
      { flag: "--base <ref>", description: "Git ref for removed-claim & append-only checks" },
      { flag: "--json", description: "Emit CheckReport v1 JSON on stdout" },
    ],
    exitCodes: { "0": "no errors", "1": "ledger errors found", "2": "usage error" },
    jsonKeys: ["version", "ok", "claims", "problems[]"],
  },
  guide: {
    usage: "tug guide [--format agents|skill|json] [--json]",
    summary: "Print ready-to-paste onboarding guide for AI agents (AGENTS.md, SKILL.md, or JSON)",
    examples: [
      "tug guide",
      "tug guide --format skill > .claude/skills/tugtest/SKILL.md",
      "tug guide --json",
    ],
    options: [
      { flag: "--format <agents|skill|json>", description: "Output format (default: agents)" },
      { flag: "--json", description: "Shorthand for --format json" },
    ],
    exitCodes: { "0": "guide printed", "2": "usage error" },
    jsonKeys: ["version", "workflow[]", "rules[]", "commands[]"],
  },
  help: {
    usage: "tug help [<command>] [--json]",
    summary: "Show top-level usage, subcommand help, or full machine-readable CLI schema",
    examples: ["tug help", "tug help find", "tug help --json"],
    options: [{ flag: "--json", description: "Emit full CLI schema v1 JSON on stdout" }],
    exitCodes: { "0": "help printed", "2": "unknown command" },
    jsonKeys: ["version", "name", "cliVersion", "exitCodes", "workflow[]", "commands"],
  },
};

export const COMMAND_NAMES = Object.keys(COMMANDS_SPEC) as CommandName[];

export function isCommandName(v: string): v is CommandName {
  return v in COMMANDS_SPEC;
}

export function formatTopHelp(): string {
  const cmdLines = COMMAND_NAMES.map(
    (name) => `  ${name.padEnd(10)} ${COMMANDS_SPEC[name].summary}`,
  );
  const flowLines = WORKFLOW_STEPS.map((s) => `  ${s.step}. ${s.command}\n     ${s.purpose}`);
  return [
    "Usage: tug <command> [options]",
    "",
    "Seam-verification CLI for TypeScript: catch test theater, break seams, and ratchet confidence.",
    "",
    "Commands:",
    ...cmdLines,
    "",
    "Workflow:",
    ...flowLines,
    "",
    "Global options:",
    "  -h, --help      Show help (also works on every subcommand: `tug <command> --help`)",
    "  -V, --version   Print CLI version",
    "  --json          Structured version-1 JSON on stdout (including errors); logs stay on stderr",
    "  -q, --quiet     Suppress progress logs on stderr (find, prove, guard)",
    "",
    "Exit codes:",
    ...Object.entries(EXIT_CODES).map(([code, desc]) => `  ${code}  ${desc}`),
    "",
    "Machine-readable schema: `tug help --json` | Agent onboarding: `tug guide --format skill`",
  ].join("\n");
}

export function formatCommandHelp(name: CommandName): string {
  const spec = COMMANDS_SPEC[name];
  const lines = [
    `Usage: ${spec.usage}`,
    "",
    spec.summary,
    "",
    "Examples:",
    ...spec.examples.map((e) => `  ${e}`),
    "",
    "Options:",
    ...spec.options.map((o) => `  ${o.flag.padEnd(28)} ${o.description}`),
    "",
    "Exit codes:",
    ...Object.entries(spec.exitCodes).map(([code, desc]) => `  ${code}  ${desc}`),
  ];
  if (spec.jsonKeys) {
    lines.push("", `JSON output (version 1): { ${spec.jsonKeys.join(", ")} }`);
  }
  return lines.join("\n");
}

export function helpSchemaJson(cliVersion: string) {
  return {
    version: 1 as const,
    name: "tug",
    cliVersion,
    ioContract: {
      stdout: "Primary result (pure JSON when --json is set, including error envelopes)",
      stderr: "Human progress logs (suppress with --quiet / -q) or plain-text errors",
    },
    exitCodes: EXIT_CODES,
    workflow: WORKFLOW_STEPS,
    commands: COMMANDS_SPEC,
  };
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0] as number;
    dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const cur = dp[i] as number;
      dp[i] =
        a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[i - 1] as number, dp[i] as number);
      prev = cur;
    }
  }
  return dp[a.length] as number;
}

export function suggestCommand(input: string): CommandName | undefined {
  let best: { name: CommandName; dist: number } | undefined;
  for (const name of COMMAND_NAMES) {
    const dist = editDistance(input.toLowerCase(), name);
    if (dist <= 2 && (!best || dist < best.dist)) best = { name, dist };
  }
  return best?.name;
}
