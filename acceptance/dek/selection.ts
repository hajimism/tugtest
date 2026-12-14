// How often can a fix be selected without manually choosing tests or a function?
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findSymbol, locateCode, parseSource } from "../../src/ast/source.ts";
import { history } from "../../src/commands/capture/history.ts";
import { gitOrThrow } from "../../src/infra/git.ts";

const checkout = process.argv[2];
assert(checkout, "Usage: bun acceptance/dek/selection.ts <local dek checkout>");
const auto = process.argv.includes("--auto");
const replay = process.argv.includes("--replay");
function measure(fix: string) {
  const cwd = mkdtempSync(join(tmpdir(), "tug-measure-"));
  try {
    gitOrThrow(cwd, [
      "clone",
      "--shared",
      "--no-checkout",
      "--quiet",
      resolve(checkout as string),
      ".",
    ]);
    gitOrThrow(cwd, ["checkout", "-q", "--detach", fix]);
    const install = Bun.spawnSync([process.execPath, "install", "--frozen-lockfile"], { cwd });
    assert.equal(install.exitCode, 0, install.stderr.toString().slice(-500));
    const result = Bun.spawnSync(
      [
        process.execPath,
        resolve(import.meta.dir, "../../src/cli.ts"),
        "capture",
        "--json",
        ...(auto ? ["--auto"] : []),
      ],
      { cwd, env: { ...process.env, MISE_NODE_VERSION: "24.22.3", MISE_RUMDL_VERSION: "0.3.0" } },
    );
    if (!result.stdout.length) throw new Error(result.stderr.toString().slice(-500));
    const r = JSON.parse(result.stdout.toString());
    if (auto)
      return JSON.stringify({
        status: r.status,
        total: r.search?.total,
        attempts: r.search?.attempts.map(
          (a: {
            verified: boolean;
            before: string;
            after: string;
            target: string;
            tests: string;
          }) => [a.before, a.after, a.verified, a.target, a.tests],
        ),
        error: r.error?.message,
      });
    return [r.before, r.after, r.status].join(" ");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
const tip = "a8da6ca06737f26ae47890f76cf46a4f064d8114";
function anchor(root: string, item: ReturnType<typeof history>) {
  const [file, name] = item.target.split("#");
  assert(file && name);
  const source = gitOrThrow(root, ["show", `${tip}:${file}`]);
  const symbol = findSymbol(parseSource(file, source), name);
  return symbol.ok && locateCode(source, symbol.symbol, item.code).ok ? "located" : "drifted";
}
const root = mkdtempSync(join(tmpdir(), "tug-select-"));
try {
  const git = (...args: string[]) => gitOrThrow(root, args);
  git("clone", "--shared", "--no-checkout", "--quiet", resolve(checkout), ".");
  const fixes = git(
    "log",
    "--no-merges",
    "--format=%H",
    "--grep=^fix",
    "-20",
    tip,
    "--",
    "src/core",
  )
    .trim()
    .split("\n");
  assert.equal(fixes.length, 20);
  for (const fix of fixes) {
    if (auto) {
      if (
        !process.env.TUG_FIX_FILTER ||
        new RegExp(process.env.TUG_FIX_FILTER).test(fix.slice(0, 7))
      )
        console.log(fix.slice(0, 7), measure(fix));
      continue;
    }
    const files = git(
      "diff",
      "--no-renames",
      "--name-only",
      "-z",
      "--diff-filter=AM",
      `${fix}^`,
      fix,
    )
      .split("\0")
      .filter((x) => /\.[cm]?[jt]sx?$/.test(x));
    if (files.length) git("checkout", fix, "--", ...files);
    try {
      const selected = history(root, fix);
      console.log(
        fix.slice(0, 7),
        "selected",
        selected.target,
        selected.test,
        anchor(root, selected),
        replay ? measure(fix) : "",
      );
    } catch (e) {
      const msg = String(e);
      const flag = msg.match(/Choose (--tests|--target) from changed files or functions: (.+)/);
      if (!flag) throw e;
      console.log(
        fix.slice(0, 7),
        flag[1],
        flag[2] === "none eligible" ? 0 : flag[2]?.split(", ").length,
      );
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
