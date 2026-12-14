// CLI argument parsing and output dispatch for `tug find`.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseDuration, parseJobs, parseRunner, parseTargetSpec } from "../../core/args.ts";
import { TargetError, UsageError } from "../../core/errors.ts";
import { diffTargets, find, formatFind, formatPropose, hotspots, type Target } from "./index.ts";

export async function runFindCli(
  root: string,
  args: string[],
  defaultJobs: string,
): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: false },
      quiet: { type: "boolean", short: "q", default: false },
      timeout: { type: "string", default: "120s" },
      jobs: { type: "string", default: defaultJobs },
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
  const modes = [values.hotspots, values.diff !== undefined, positionals.length > 0].filter(
    Boolean,
  );
  if (modes.length > 1)
    throw new UsageError("use only one of <file>#<symbol>, --diff <ref>, or --hotspots");

  let targets: Target[];
  if (values.diff !== undefined) {
    targets = diffTargets(root, values.diff);
    if (targets.length === 0) {
      const empty = {
        version: 1,
        dirty: true,
        ms: 0,
        testFiles: 0,
        testRuns: 0,
        failingFiles: [],
        targets: [],
      };
      console.log(
        values.json
          ? JSON.stringify(empty, null, 2)
          : `No changed functions found since ${values.diff}.`,
      );
      return 0;
    }
  } else if (values.hotspots) {
    const top = Number(values.top);
    if (!Number.isInteger(top) || top < 1)
      throw new UsageError(`--top "${values.top}" must be a positive integer`);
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
      if (!values.quiet)
        console.error(`tug find: no fix commits touching functions since "${values.since}"`);
      return 0;
    }
  } else {
    if (positionals.length === 0)
      throw new UsageError("specify <file>#<symbol>, --diff <ref>, or --hotspots");
    targets = positionals.map(parseTargetSpec);
  }
  try {
    const r = await find(root, targets, {
      timeoutMs: parseDuration(values.timeout),
      jobs: parseJobs(values.jobs),
      runner: parseRunner(values.runner),
      ...(values.tests?.length ? { tests: values.tests } : {}),
      keep: values.keep,
      log: values.quiet ? () => {} : (l) => console.error(l),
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
