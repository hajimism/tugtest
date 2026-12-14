import { captureHelp } from "./capture-help.ts";
import { type CommandName, describeOptions } from "./options.ts";

const GROUPS = [
  { title: "Protect fixes", commands: ["capture", "guard"] },
  { title: "Explore changes", commands: ["find", "audit"] },
  { title: "Inspect saved claims", commands: ["check", "prove"] },
  { title: "Resolve intent", commands: ["ask", "decide"] },
  { title: "Get help", commands: ["help", "guide"] },
] as const satisfies readonly { title: string; commands: readonly CommandName[] }[];

type OptionSpec = ReturnType<typeof describeOptions>[number];

type CommandSpec = {
  usage: string;
  summary: string;
  examples: string[];
  options: OptionSpec[];
  exitCodes: Record<string, string>;
  jsonKeys?: string[];
};

export const EXIT_CODES: Record<string, string> = {
  "0": "passed or completed (find can report gaps)",
  "1": "failed check, insufficient evidence, regression or execution error",
  "2": "usage error, unknown command, or invalid arguments",
};

// Independent entry points. Keep the numbered v1 workflow for existing clients.
export const WORKFLOW_STEPS = [
  {
    task: "Verify a fix",
    command: "tug capture --fix HEAD --auto --json",
    purpose: "Review the inverse and witnesses before saving with --write.",
  },
  {
    task: "Explore a PR",
    command: "tug find --diff origin/main --json --quiet",
    purpose: "Review survived and unreached changes. Use --propose to preview a ledger.",
  },
  {
    task: "Review test edits",
    command: "tug audit --diff origin/main --json",
    purpose: "Inspect static findings without running tests.",
  },
  {
    task: "Validate a ledger",
    command: "tug check --json",
    purpose: "Check sources, anchors and decisions without running tests.",
  },
  {
    task: "Replay a claim",
    command: "tug prove <claim> --json --quiet",
    purpose: "Inspect the failing tests for one claim. Omit the ID to replay all.",
  },
  {
    task: "Check a PR in CI",
    command: "tug guard --require-baseline --json --quiet",
    purpose: "Restore a trusted baseline first. For an initial run use tug guard --all.",
  },
  {
    task: "Resolve intent",
    command: "tug ask --json",
    purpose: "Ask the human before recording their words with tug decide.",
  },
].map((route, i) => ({ step: i + 1, ...route }));

const COMMANDS_SPEC: Record<CommandName, CommandSpec> = {
  audit: {
    usage: "tug audit [--diff <ref>] [--strict] [--json]",
    summary: "Check test integrity and PR edits without running tests",
    examples: ["tug audit", "tug audit --diff origin/main --json", "tug audit --strict --json"],
    options: describeOptions("audit"),
    exitCodes: { "0": "no error findings", "1": "error findings detected", "2": "usage error" },
    jsonKeys: ["version", "ok", "filesScanned", "testsScanned", "findings[]", "ms"],
  },
  capture: { ...captureHelp, options: describeOptions("capture") },
  find: {
    usage: "tug find (<file>#<symbol>... | --diff <ref> | --hotspots) [options]",
    summary: "Find changes your tests miss, without a ledger",
    examples: [
      "tug find --diff origin/main --json --quiet",
      "tug find src/pricing.ts#applyCoupon --tests tests/order.test.ts --json",
      "tug find --hotspots --top 5 --propose-out tug/hotspots.yaml",
    ],
    options: describeOptions("find"),
    exitCodes: { "0": "scan completed", "2": "usage error or invalid target" },
    jsonKeys: [
      "version",
      "dirty",
      "ms",
      "testFiles",
      "testRuns",
      "failingFiles[]",
      "targets[]",
      "hotspots[]?",
      "yaml?",
      "proposed?",
    ],
  },
  prove: {
    usage: "tug prove [<claim>...] [options]",
    summary: "Run saved claims and inspect which tests catch each break",
    examples: [
      "tug prove --json --quiet",
      "tug prove pricing/coupon#vip-override --json",
      "tug prove --runner vitest --jobs 4",
    ],
    options: describeOptions("prove"),
    exitCodes: {
      "0": "all targeted claims held",
      "1": "one or more claims not held",
      "2": "usage error",
    },
    jsonKeys: ["version", "dirty", "ms", "testRuns", "claims[]"],
  },
  guard: {
    usage: "tug guard [--all] [--require-baseline] [options]",
    summary: "Replay saved defects and block lost detection in CI",
    examples: [
      "tug guard --json --quiet",
      "TUG_SEED=$SECRET tug guard --require-baseline --comment .tug/comment.md --json",
    ],
    options: describeOptions("guard"),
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
      "witnessLosses[]",
      "adapted[]",
      "reuse",
      "testRuns",
      "ms",
    ],
  },
  ask: {
    usage: "tug ask [--format chat|json] [--limit <n>] [--json]",
    summary: "List unresolved questions for a human",
    examples: ["tug ask", "tug ask --json --limit 5"],
    options: describeOptions("ask"),
    exitCodes: { "0": "questions generated", "2": "usage error" },
    jsonKeys: ["version", "questions[]"],
  },
  decide: {
    usage:
      'tug decide <question|claim> <spec|bug|ignore|rewrite|unsure> --quote "<words>" [options]',
    summary: "Record a human decision and its original wording",
    examples: [
      'tug decide q-1234 spec --quote "Required by customer SLA" --json',
      'tug decide area/fn#claim ignore --quote "Legacy telemetry only" --via human',
    ],
    options: describeOptions("decide"),
    exitCodes: { "0": "decision appended", "2": "usage error or unknown claim/question" },
    jsonKeys: ["version", "file", "record"],
  },
  check: {
    usage: "tug check [--base <ref>] [--json]",
    summary: "Validate the ledger and its history without running tests",
    examples: ["tug check", "tug check --base origin/main --json"],
    options: describeOptions("check"),
    exitCodes: { "0": "no errors", "1": "ledger errors found", "2": "usage error" },
    jsonKeys: ["version", "ok", "claims", "problems[]"],
  },
  guide: {
    usage: "tug guide [--format agents|skill|json] [--json]",
    summary: "Generate instructions for coding agents",
    examples: [
      "tug guide",
      "tug guide --format skill > .claude/skills/tugtest/SKILL.md",
      "tug guide --json",
    ],
    options: describeOptions("guide"),
    exitCodes: { "0": "guide printed", "2": "usage error" },
    jsonKeys: ["version", "workflow[]", "rules[]", "commands[]"],
  },
  help: {
    usage: "tug help [<command>] [--json]",
    summary: "Show usage or the JSON command schema",
    examples: ["tug help", "tug help find", "tug help find --json", "tug help --json"],
    options: describeOptions("help"),
    exitCodes: { "0": "help printed", "2": "unknown command" },
    jsonKeys: ["version", "name", "cliVersion", "exitCodes", "workflow[]", "groups[]", "commands"],
  },
};

export const COMMAND_NAMES = Object.keys(COMMANDS_SPEC) as CommandName[];

export function isCommandName(v: string): v is CommandName {
  return Object.hasOwn(COMMANDS_SPEC, v);
}

export function formatTopHelp(): string {
  return [
    "Usage: tug <command> [options]",
    "",
    "Would your TypeScript tests catch a bug you already fixed?",
    "",
    ...GROUPS.flatMap(({ title, commands }) => [
      title,
      ...commands.map((name) => `  ${name.padEnd(10)} ${COMMANDS_SPEC[name].summary}`),
      "",
    ]),
    "Workflow: choose a starting point",
    ...WORKFLOW_STEPS.slice(0, 2).map(({ task, command }) => `  ${task.padEnd(16)} ${command}`),
    "",
    "Options: -h, --help    -V, --version    --json    -q, --quiet (find, prove, guard)",
    "",
    "Exit codes:",
    ...Object.entries(EXIT_CODES).map(([code, desc]) => `  ${code}  ${desc}`),
    "",
    "tug help <command> for examples · tug help --json for the full schema",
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
    ...["Options", "Selection", "Baseline", "Execution", "Output"].flatMap((section) => {
      const options = spec.options.filter((o) => o.group === section);
      return options.length
        ? [`${section}:`, ...options.map((o) => `  ${o.flag.padEnd(24)} ${o.description}`), ""]
        : [];
    }),
    "Exit codes:",
    ...Object.entries(spec.exitCodes).map(([code, desc]) => `  ${code}  ${desc}`),
  ];
  if (spec.jsonKeys) {
    lines.push("", "JSON fields (v1, varies by mode):");
    let row = " ";
    for (const key of spec.jsonKeys) {
      if (row.length + key.length > 78) {
        lines.push(row);
        row = " ";
      }
      row += ` ${key}`;
    }
    lines.push(row);
  }
  return lines.join("\n");
}

export function helpSchemaJson(cliVersion: string, target?: CommandName) {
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
    groups: GROUPS,
    commands: target ? { [target]: COMMANDS_SPEC[target] } : COMMANDS_SPEC,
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
