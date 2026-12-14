#!/usr/bin/env bun
// tug (tugtest): verify that your tests notice when the seams between parts break.
import { mkdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import pkg from "../package.json";
import { audit, formatAudit } from "./commands/audit/index.ts";
import { runCaptureCli } from "./commands/capture/index.ts";
import { check, formatCheck } from "./commands/check/index.ts";
import { askQuestions, formatAskChat, recordDecision } from "./commands/decisions/index.ts";
import { runFindCli } from "./commands/find/cli.ts";
import { BASELINE, formatComment, formatGuard, GUARD_OUT, guard } from "./commands/guard/index.ts";
import { formatProof, runProveCommand } from "./commands/prove/index.ts";
import { parseDuration, parseJobs, parseRunner } from "./core/args.ts";
import { UsageError } from "./core/errors.ts";
import { formatGuide, type GuideFormat } from "./core/guide.ts";
import {
  type CommandName,
  formatCommandHelp,
  formatTopHelp,
  helpSchemaJson,
  isCommandName,
  suggestCommand,
} from "./core/help.ts";

const DEFAULT_JOBS = String(Math.max(1, Math.min(4, availableParallelism())));
const root = process.cwd();
const isHelpFlag = (args: string[]) => args.includes("--help") || args.includes("-h");
const wantsJson = (args: string[]) => args.includes("--json");
const logger = (quiet: boolean) => (quiet ? () => {} : (l: string) => console.error(l));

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
  console.log(
    values.json
      ? JSON.stringify({ version: 1, ok, claims: r.claims, problems: r.problems }, null, 2)
      : formatCheck(r),
  );
  return ok ? 0 : 1;
}

async function proveCommand(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: false },
      quiet: { type: "boolean", short: "q", default: false },
      timeout: { type: "string", default: "120s" },
      jobs: { type: "string", default: DEFAULT_JOBS },
      runner: { type: "string", default: "auto" },
      keep: { type: "boolean", default: false },
    },
  });
  const p = await runProveCommand(root, {
    names: positionals,
    timeoutMs: parseDuration(values.timeout),
    jobs: parseJobs(values.jobs),
    runner: parseRunner(values.runner),
    keep: values.keep,
    log: logger(values.quiet),
  });
  console.log(values.json ? JSON.stringify(p, null, 2) : formatProof(p));
  return p.claims.every((c) => c.state === "held") ? 0 : 1;
}

async function guardCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      base: { type: "string" },
      baseline: { type: "string", default: BASELINE },
      out: { type: "string", default: GUARD_OUT },
      "require-baseline": { type: "boolean", default: false },
      incremental: { type: "string" },
      all: { type: "boolean", default: false },
      jobs: { type: "string", default: DEFAULT_JOBS },
      runner: { type: "string", default: "auto" },
      comment: { type: "string" },
      json: { type: "boolean", default: false },
      quiet: { type: "boolean", short: "q", default: false },
      timeout: { type: "string", default: "120s" },
    },
  });
  if (values.incremental !== undefined && !values.incremental.trim())
    throw new UsageError("--incremental requires a nonempty environment key");
  const seed = process.env.TUG_SEED ?? process.env.CT_SEED;
  if (!seed && !values.quiet) console.error("tug guard: TUG_SEED not set; skipping holdout breaks");
  const r = await guard(root, {
    baseline: values.baseline,
    out: values.out,
    all: values.all,
    ...(values.incremental ? { incremental: values.incremental } : {}),
    requireBaseline: values["require-baseline"],
    jobs: parseJobs(values.jobs),
    runner: parseRunner(values.runner),
    timeoutMs: parseDuration(values.timeout),
    log: logger(values.quiet),
    ...(values.base !== undefined ? { base: values.base } : {}),
    ...(seed ? { seed } : {}),
  });
  if (values.comment !== undefined) {
    const dest = resolve(root, values.comment);
    mkdirSync(dirname(dest), { recursive: true });
    await Bun.write(dest, formatComment(r));
  }
  const { result: _hidden, ...publicReport } = r;
  console.log(values.json ? JSON.stringify(publicReport, null, 2) : formatGuard(r));
  return r.ok ? 0 : 1;
}

async function askCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      format: { type: "string", default: "chat" },
      limit: { type: "string", default: "5" },
      json: { type: "boolean", default: false },
    },
  });
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1)
    throw new UsageError(`--limit "${values.limit}" must be a positive integer`);
  if (values.format !== "chat" && values.format !== "json")
    throw new UsageError(`--format "${values.format}" must be "chat" or "json"`);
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
      ? JSON.stringify({ version: 1, ...res }, null, 2)
      : `Recorded ${res.record.answer} for ${res.record.claim} in ${res.file}`,
  );
  return 0;
}

async function guideCommand(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      format: { type: "string", default: "agents" },
      json: { type: "boolean", default: false },
    },
  });
  const fmt = values.json ? "json" : values.format;
  if (fmt !== "agents" && fmt !== "skill" && fmt !== "json")
    throw new UsageError(`--format "${fmt}" must be "agents", "skill", or "json"`);
  console.log(formatGuide(fmt as GuideFormat));
  return 0;
}

async function helpCommand(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { json: { type: "boolean", default: false } },
  });
  if (values.json) {
    console.log(JSON.stringify(helpSchemaJson(pkg.version), null, 2));
    return 0;
  }
  const target = positionals[0];
  if (target === undefined) {
    console.log(formatTopHelp());
    return 0;
  }
  if (!isCommandName(target)) {
    const suggestion = suggestCommand(target);
    const hint = suggestion ? ` Did you mean \`tug ${suggestion}\`?` : "";
    throw new UsageError(`unknown command "${target}".${hint}`);
  }
  console.log(formatCommandHelp(target));
  return 0;
}

const COMMANDS: Record<CommandName, (args: string[]) => Promise<number>> = {
  audit: auditCommand,
  check: checkCommand,
  capture: (args) => runCaptureCli(root, args),
  prove: proveCommand,
  find: (args) => runFindCli(root, args, DEFAULT_JOBS),
  guard: guardCommand,
  ask: askCommand,
  decide: decideCommand,
  guide: guideCommand,
  help: helpCommand,
};

function emitError(
  jsonMode: boolean,
  code: string,
  command: string | undefined,
  message: string,
  hint: string,
  exitCode: number,
): never {
  if (jsonMode) {
    console.log(
      JSON.stringify(
        {
          version: 1,
          ok: false,
          error: { code, ...(command ? { command } : {}), message, hint },
        },
        null,
        2,
      ),
    );
  } else {
    console.error(`${command ? `tug ${command}` : "tug"}: ${message}`);
    if (hint) console.error(hint);
  }
  process.exit(exitCode);
}

const [command, ...rest] = process.argv.slice(2);
const jsonOut = wantsJson(rest);

if (command === "--version" || command === "-V") {
  console.log(pkg.version);
} else if (command === "--help" || command === "-h") {
  console.log(formatTopHelp());
} else if (command === undefined) {
  console.error(formatTopHelp());
  process.exit(2);
} else if (!isCommandName(command)) {
  const suggestion = suggestCommand(command);
  const hint = suggestion
    ? `Did you mean \`tug ${suggestion}\`? Run \`tug --help\` for all commands.`
    : "Run `tug --help` or `tug help --json` to list all commands.";
  if (jsonOut) {
    emitError(true, "UNKNOWN_COMMAND", command, `unknown command "${command}"`, hint, 2);
  }
  console.error(`tug: unknown command "${command}"`);
  if (suggestion) console.error(`Did you mean \`tug ${suggestion}\`?\n`);
  console.error(formatTopHelp());
  process.exit(2);
} else if (isHelpFlag(rest)) {
  console.log(formatCommandHelp(command));
} else {
  COMMANDS[command](rest).then(
    (code) => {
      if (code !== 0) process.exit(code);
    },
    (e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      const isUsage =
        e instanceof UsageError ||
        (e instanceof Error && (e as { code?: string }).code?.startsWith("ERR_PARSE_ARGS_"));
      const hint = `Run \`tug ${command} --help\` to see usage and examples.`;
      emitError(
        jsonOut,
        isUsage ? "USAGE_ERROR" : "INTERNAL_ERROR",
        command,
        msg,
        hint,
        isUsage ? 2 : 1,
      );
    },
  );
}
