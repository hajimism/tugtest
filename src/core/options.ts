// parseArgs reads type, multiple, default and short. Help reads the same entries.
const flag = (description: string) => ({ type: "boolean" as const, default: false, description });
const value = (label: string, description: string) => ({
  type: "string" as const,
  label,
  description,
});
const json = flag("Print version 1 JSON to stdout");
const runner = { ...value("mode", "auto | bun | vitest | jest | playwright"), default: "auto" };
const timeout = { ...value("dur", "Per test run, e.g. 500ms, 120s or 2m"), default: "120s" };
const jobs = value("n", "Parallel worker copies (default min(4, CPUs))");
const quiet = { ...flag("Suppress progress on stderr"), short: "q" };
const keep = flag("Keep the isolated copy for debugging");
const parallel = { runner, timeout, jobs };
const base = value("ref", "Compare ledger history against a Git ref");

export const OPTIONS = {
  capture: {
    fix: { ...value("commit", "Single-parent fix"), default: "HEAD" },
    target: value("file#symbol", "One existing function changed by the fix"),
    tests: value("file", "One added or modified test file"),
    auto: flag("Search ranked pairs. Saving needs a complete search and one verified pair"),
    split: flag("Test individual edits for one pair. Incompatible with --auto"),
    limit: value("n", "Budget for --auto pairs or --split edits (default 4)"),
    write: flag("Save verified claims to a new file. Omit to preview"),
    runner,
    timeout,
    json,
  },
  find: {
    diff: value("ref", "Scan lines changed since a Git ref"),
    hotspots: flag("Rank functions by fix commits"),
    top: { ...value("n", "Number of hotspots to inspect"), default: "5" },
    since: { ...value("date", "Git history window for --hotspots"), default: "12 months ago" },
    list: flag("With --hotspots, list the ranking without running tests"),
    tests: { ...value("path|glob", "Select test files or directories"), multiple: true as const },
    propose: flag("Preview a YAML ledger draft (yaml field with --json)"),
    "propose-out": value("file", "Write the draft to a file"),
    area: value("name", "Set the proposed ledger area"),
    ...parallel,
    keep,
    quiet,
    json,
  },
  audit: {
    diff: value("ref", "Check test and ledger changes since a Git ref"),
    strict: flag("Treat warnings as errors"),
    json,
  },
  check: { base, json },
  prove: { ...parallel, keep, quiet, json },
  guard: {
    base,
    baseline: value("file", "Read prior evidence (default .tug/baseline.json)"),
    "require-baseline": flag("Fail if the baseline is missing"),
    all: flag("Recheck every claim without reusing results"),
    incremental: value(
      "context",
      "Allow 24h reuse for eligible Bun captures. Change the key when external inputs change",
    ),
    out: value("file", "Write the next baseline (default .tug/guard.json)"),
    comment: value("file", "Write a Markdown PR comment"),
    ...parallel,
    quiet,
    json,
  },
  ask: {
    limit: { ...value("n", "Maximum questions"), default: "5" },
    format: { ...value("chat|json", "Question format"), default: "chat" },
    json,
  },
  decide: {
    quote: { ...value("words", "Required verbatim human reply"), default: "" },
    text: value("new", "New claim text for rewrite"),
    by: value("name", "Decision author (default git user.name)"),
    via: { ...value("agent|human", "Who recorded the decision"), default: "agent" },
    json,
  },
  guide: { format: { ...value("agents|skill|json", "Guide format"), default: "agents" }, json },
  help: { json },
};

export type CommandName = keyof typeof OPTIONS;

function groupFor(name: CommandName, key: string) {
  if (!["capture", "find", "prove", "guard"].includes(name)) return "Options";
  if (["json", "quiet", "comment", "out", "propose", "propose-out", "area", "write"].includes(key))
    return "Output";
  if (["runner", "timeout", "jobs", "keep", "all", "incremental"].includes(key)) return "Execution";
  return name === "guard" ? "Baseline" : "Selection";
}

export function describeOptions(name: CommandName) {
  return Object.entries(OPTIONS[name]).map(([key, spec]) => {
    const short = "short" in spec ? `-${spec.short}, ` : "";
    const arg = "label" in spec ? ` <${spec.label}>` : "";
    const repeat = "multiple" in spec && spec.multiple ? " (repeatable)" : "";
    const fallback = "default" in spec && spec.default ? ` (default ${spec.default})` : "";
    return {
      name: key,
      group: groupFor(name, key),
      type: spec.type,
      ...("default" in spec ? { default: spec.default } : {}),
      ...("multiple" in spec ? { multiple: spec.multiple } : {}),
      ...("short" in spec ? { short: spec.short } : {}),
      flag: `${short}--${key}${arg}`,
      description: spec.description + repeat + fallback,
    };
  });
}
