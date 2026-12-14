// CLI argument parsing and output dispatch for `tug find`.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseDuration, parseJobs, parseRunner, parseTargetSpec } from "../../core/args.ts";
import { TargetError, UsageError } from "../../core/errors.ts";
import { OPTIONS } from "../../core/options.ts";
import { gitTry } from "../../infra/git.ts";
import { diffTargets, find, formatFind, formatPropose, hotspots, type Target } from "./index.ts";

export async function runFindCli(
  root: string,
  args: string[],
  defaultJobs: string,
): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: OPTIONS.find,
  });
  const modes = [values.hotspots, values.diff !== undefined, positionals.length > 0].filter(
    Boolean,
  );
  if (modes.length > 1)
    throw new UsageError("use only one of <file>#<symbol>, --diff <ref>, or --hotspots");

  const execution = {
    timeoutMs: parseDuration(values.timeout),
    jobs: parseJobs(values.jobs ?? defaultJobs),
    runner: parseRunner(values.runner),
  };
  let targets: Target[];
  if (values.diff !== undefined) {
    targets = diffTargets(root, values.diff);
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
  } else {
    if (positionals.length === 0)
      throw new UsageError("specify <file>#<symbol>, --diff <ref>, or --hotspots");
    targets = positionals.map(parseTargetSpec);
  }
  if (!targets.length) {
    if (values.json) {
      const status = gitTry(root, ["status", "--porcelain"]);
      console.log(
        JSON.stringify(
          {
            version: 1,
            dirty: !status.ok || !!status.out.trim(),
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
    } else if (values.diff !== undefined)
      console.log(`No changed functions found since ${values.diff}.`);
    else if (!values.quiet)
      console.error(`tug find: no fix commits touching functions since "${values.since}"`);
    return 0;
  }
  try {
    const r = await find(root, targets, {
      ...execution,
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
      const yaml = formatPropose(r, values.area ? { area: values.area } : {});
      console.log(values.json ? JSON.stringify({ ...r, yaml }, null, 2) : yaml);
    } else {
      console.log(values.json ? JSON.stringify(r, null, 2) : formatFind(r));
    }
    return 0;
  } catch (e) {
    if (e instanceof TargetError) throw new UsageError(e.message);
    throw e;
  }
}
