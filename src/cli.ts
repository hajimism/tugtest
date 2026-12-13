#!/usr/bin/env bun
// tug (tugtest): verify that your tests notice when the seams between parts break.
import { mkdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import pkg from "../package.json";
import { audit, formatAudit } from "./audit.ts";
import { check, formatCheck, UsageError } from "./check.ts";
import { askQuestions, formatAskChat, recordDecision } from "./decisions.ts";
import { find, formatFind, formatPropose, type Target, TargetError } from "./find.ts";
import { BASELINE, formatComment, formatGuard, GUARD_OUT, guard } from "./guard.ts";
import { diffTargets, hotspots } from "./hotspots.ts";
import { loadLedger } from "./ledger.ts";
import { prove, selectClaims } from "./prove.ts";
import { formatProof, saveResults } from "./results.ts";
import type { RunnerOption } from "./run.ts";

const DEFAULT_JOBS = String(Math.max(1, Math.min(4, availableParallelism())));

const USAGE = `Usage: tug <command>

  audit [--diff <ref>] [--strict] [--json]
                                  Fast (<1s) static test-integrity & anti-tampering gate
  find <file>#<symbol>... [--tests <path|glob>] [--runner <auto|bun|vitest|jest|playwright>] [--propose] [--area <name>] [--propose-out <file>] [--jobs <n>] [--json] [--timeout 120s]
  find --diff <ref> [--tests <path|glob>] [--runner <auto|bun|vitest|jest|playwright>] [--propose] [--jobs <n>] [--json] [--timeout 120s]
  find --hotspots [--top 5] [--since "12 months ago"] [--list] [--tests <path|glob>] [--propose] [--jobs <n>] [--json]
                                  Break seams without a ledger and list where no test notices
  prove [<claim>...] [--runner <auto|bun|vitest|jest|playwright>] [--jobs <n>] [--json] [--timeout 120s] [--keep]
                                  Prove claims in the thin ledger (tug/*.yaml or confidence/*.yaml)
  guard [--base <ref>] [--baseline .tug/baseline.json] [--out .tug/guard.json]
        [--require-baseline] [--all] [--runner <auto|bun|vitest|jest|playwright>] [--jobs <n>] [--comment <file>] [--json] [--timeout 120s]
                                  Ratchet CI gate: stop only when won confidence is lost
  ask [--format chat|json] [--limit 5]
                                  Generate counterfactual questions for undecided impl claims
  decide <question|claim> <spec|bug|ignore|rewrite|unsure> --quote "<words>" [--text "<new>"]
                                  Record a human decision in append-only decisions.jsonl
  check [--base <ref>] [--json]   Validate ledger integrity (rules 1-4, 6, 7)
  --version                       Print version
  --help                          Show this help

See README.md for the full design.`;

const root = process.cwd();

export function parseDuration(v: string): number {
  const m = /^(\d+)(ms|s|m)$/.exec(v);
  if (!m) throw new UsageError(`"${v}" is not a valid duration (use e.g. 120s, 500ms, 2m)`);
  const n = Number(m[1]);
  return m[2] === "ms" ? n : m[2] === "s" ? n * 1000 : n * 60_000;
}

function parseJobs(v: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--jobs "${v}" must be an integer >= 1`);
  return n;
}

const VALID_RUNNERS = new Set<RunnerOption>(["auto", "bun", "vitest", "jest", "playwright"]);

function parseRunner(v: string): RunnerOption {
  if (!VALID_RUNNERS.has(v as RunnerOption))
    throw new UsageError(`--runner "${v}" must be one of: auto, bun, vitest, jest, playwright`);
  return v as RunnerOption;
}

async function auditCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      diff: { type: "string" },
      strict: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
  });
  const r = await audit(root, {
    ...(values.diff !== undefined ? { diff: values.diff } : {}),
    strict: values.strict,
  });
  console.log(values.json ? JSON.stringify(r, null, 2) : formatAudit(r));
  return r.ok ? 0 : 1;
}

async function checkCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: { base: { type: "string" }, json: { type: "boolean", default: false } },
  });
  const r = await check(root, values.base === undefined ? {} : { base: values.base });
  const ok = !r.problems.some((p) => p.level === "error");
  if (values.json)
    console.log(
      JSON.stringify({ version: 1, ok, claims: r.claims, problems: r.problems }, null, 2),
    );
  else console.log(formatCheck(r));
  return ok ? 0 : 1;
}

async function proveCommand(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: false },
      timeout: { type: "string", default: "120s" },
      jobs: { type: "string", default: DEFAULT_JOBS },
      runner: { type: "string", default: "auto" },
      keep: { type: "boolean", default: false },
    },
  });
  const ledger = await loadLedger(root);
  const broken = ledger.problems.filter((p) => p.code === "E100");
  if (broken.length)
    throw new UsageError(`cannot read ledger (run \`tug check\`): ${broken[0]?.message}`);
  const claims = selectClaims(ledger.claims, positionals);
  if (typeof claims === "string") throw new UsageError(`no claim matches "${claims}"`);
  const p = await prove(root, claims, {
    timeoutMs: parseDuration(values.timeout),
    jobs: parseJobs(values.jobs),
    runner: parseRunner(values.runner),
    keep: values.keep,
    log: (l) => console.error(l),
  });
  saveResults(root, p, claims);
  console.log(values.json ? JSON.stringify(p, null, 2) : formatProof(p));
  return p.claims.every((c) => c.state === "held") ? 0 : 1;
}

async function findCommand(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: false },
      timeout: { type: "string", default: "120s" },
      jobs: { type: "string", default: DEFAULT_JOBS },
      keep: { type: "boolean", default: false },
      diff: { type: "string" },
      hotspots: { type: "boolean", default: false },
      top: { type: "string", default: "5" },
      since: { type: "string", default: "12 months ago" },
      list: { type: "boolean", default: false },
      tests: { type: "string", multiple: true },
      runner: { type: "string", default: "auto" },
      propose: { type: "boolean", default: false },
      area: { type: "string" },
      "propose-out": { type: "string" },
    },
  });
  let targets: Target[];
  const modes = [values.hotspots, values.diff !== undefined, positionals.length > 0].filter(
    Boolean,
  );
  if (modes.length > 1)
    throw new UsageError("specify only one of <file>#<symbol>, --diff <ref>, or --hotspots");

  if (values.diff !== undefined) {
    targets = diffTargets(root, values.diff);
    if (targets.length === 0) {
      if (values.json)
        console.log(
          JSON.stringify(
            {
              version: 1,
              dirty: true,
              ms: 0,
              testFiles: 0,
              testRuns: 0,
              failingFiles: [],
              targets: [],
            },
            null,
            2,
          ),
        );
      else console.log(`No changed functions found since ${values.diff}.`);
      return 0;
    }
  } else if (values.hotspots) {
    const top = Number(values.top);
    if (!Number.isInteger(top) || top < 1)
      throw new UsageError(`--top "${values.top}" must be an integer >= 1`);
    const ranked = hotspots(root, { since: values.since });
    if (values.list) {
      const shown = ranked.slice(0, top);
      if (values.json) console.log(JSON.stringify({ version: 1, hotspots: shown }, null, 2));
      else
        for (const h of shown)
          console.log(`${`${h.file}#${h.symbol}`.padEnd(48)} ${h.fixes} fix commit(s)`);
      return 0;
    }
    targets = ranked.slice(0, top);
    if (targets.length === 0) {
      console.error(`tug find: no fix commits touching functions since "${values.since}"`);
      return 0;
    }
  } else {
    if (positionals.length === 0)
      throw new UsageError("specify <file>#<symbol>, --diff <ref>, or --hotspots");
    targets = positionals.map((p) => {
      const at = p.indexOf("#");
      if (at <= 0 || at === p.length - 1)
        throw new UsageError(`"${p}" must have the form <file>#<symbol>`);
      return { file: p.slice(0, at), symbol: p.slice(at + 1) };
    });
  }
  try {
    const r = await find(root, targets, {
      timeoutMs: parseDuration(values.timeout),
      jobs: parseJobs(values.jobs),
      runner: parseRunner(values.runner),
      ...(values.tests?.length ? { tests: values.tests } : {}),
      keep: values.keep,
      log: (l) => console.error(l),
    });
    if (values["propose-out"] !== undefined) {
      const yaml = formatPropose(r, values.area ? { area: values.area } : {});
      const dest = resolve(root, values["propose-out"]);
      mkdirSync(dirname(dest), { recursive: true });
      await Bun.write(dest, yaml);
      console.log(
        values.json
          ? JSON.stringify({ ...r, proposed: values["propose-out"] }, null, 2)
          : `${formatFind(r)}\n\nWrote proposed ledger to ${values["propose-out"]}`,
      );
    } else if (values.propose) {
      console.log(formatPropose(r, values.area ? { area: values.area } : {}));
    } else {
      console.log(values.json ? JSON.stringify(r, null, 2) : formatFind(r));
    }
    return 0;
  } catch (e) {
    if (e instanceof TargetError) throw new UsageError(e.message);
    throw e;
  }
}

async function guardCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      base: { type: "string" },
      baseline: { type: "string", default: BASELINE },
      out: { type: "string", default: GUARD_OUT },
      "require-baseline": { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      jobs: { type: "string", default: DEFAULT_JOBS },
      runner: { type: "string", default: "auto" },
      comment: { type: "string" },
      json: { type: "boolean", default: false },
      timeout: { type: "string", default: "120s" },
    },
  });
  const seed = process.env.TUG_SEED ?? process.env.CT_SEED;
  if (!seed) console.error("tug guard: TUG_SEED not set; skipping holdout breaks");
  const r = await guard(root, {
    baseline: values.baseline,
    out: values.out,
    all: values.all,
    requireBaseline: values["require-baseline"],
    jobs: parseJobs(values.jobs),
    runner: parseRunner(values.runner),
    timeoutMs: parseDuration(values.timeout),
    log: (l) => console.error(l),
    ...(values.base !== undefined ? { base: values.base } : {}),
    ...(seed ? { seed } : {}),
  });
  if (values.comment !== undefined) await Bun.write(values.comment, formatComment(r));
  // The result holds every hidden break; it goes to --out only, never to stdout/logs.
  const { result: _, ...shown } = r;
  console.log(values.json ? JSON.stringify(shown, null, 2) : formatGuard(r));
  return r.ok ? 0 : 1;
}

async function askCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      format: { type: "string", default: "chat" },
      json: { type: "boolean", default: false },
      limit: { type: "string", default: "5" },
    },
  });
  if (values.format !== "chat" && values.format !== "json")
    throw new UsageError(`--format "${values.format}" must be "chat" or "json"`);
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1)
    throw new UsageError(`--limit "${values.limit}" must be an integer >= 1`);
  const questions = await askQuestions(root, { limit });
  console.log(
    values.json || values.format === "json"
      ? JSON.stringify({ version: 1, questions }, null, 2)
      : formatAskChat(questions),
  );
  return 0;
}

async function decideCommand(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      quote: { type: "string", default: "" },
      text: { type: "string" },
      by: { type: "string" },
      via: { type: "string", default: "agent" },
      json: { type: "boolean", default: false },
    },
  });
  const [target, answer] = positionals;
  if (!target || !answer)
    throw new UsageError(
      'Usage: tug decide <question|claim> <spec|bug|ignore|rewrite|unsure> --quote "<words>"',
    );
  if (values.via !== "agent" && values.via !== "human")
    throw new UsageError(`--via "${values.via}" must be "agent" or "human"`);
  const res = await recordDecision(root, {
    target,
    answer,
    quote: values.quote,
    ...(values.text !== undefined ? { rewriteText: values.text } : {}),
    ...(values.by !== undefined ? { by: values.by } : {}),
    via: values.via,
  });
  console.log(
    values.json
      ? JSON.stringify(res, null, 2)
      : `Recorded ${res.record.answer} for ${res.record.claim} in ${res.file}`,
  );
  return 0;
}

const COMMANDS: Record<string, (args: string[]) => Promise<number>> = {
  audit: auditCommand,
  check: checkCommand,
  prove: proveCommand,
  find: findCommand,
  guard: guardCommand,
  ask: askCommand,
  decide: decideCommand,
};

const [command, ...rest] = process.argv.slice(2);

if (command === "--version") {
  console.log(pkg.version);
} else if (command === "--help") {
  console.log(USAGE);
} else {
  const run = command === undefined ? undefined : COMMANDS[command];
  if (run === undefined) {
    if (command !== undefined) console.error(`tug: unknown command "${command}"\n`);
    console.error(USAGE);
    process.exit(2);
  }
  try {
    process.exit(await run(rest));
  } catch (e) {
    // 1 is kept for "ran, and found something"; anything that kept tug from running is 2.
    if (!(e instanceof UsageError) && !(e as { code?: string }).code?.startsWith("ERR_PARSE_ARGS"))
      console.error((e as Error).stack);
    console.error(`tug ${command}: ${(e as Error).message}`);
    process.exit(2);
  }
}
