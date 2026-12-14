// Replay real historical ledgers against a later checkout, including unrelated CSS additions.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { GuardFile } from "../../src/commands/guard/ratchet.ts";
import { gitOrThrow } from "../../src/infra/git.ts";

const checkout = process.argv[2];
assert(checkout, "Supply a dek checkout");
const tip = "a8da6ca06737f26ae47890f76cf46a4f064d8114";
for (const fix of ["43dd112", "5a3c52c"]) {
  const cwd = mkdtempSync(join(tmpdir(), "tug-drift-"));
  const git = (...args: string[]) => gitOrThrow(cwd, args);
  const run = (args: string[], exit = 0) => {
    const r = Bun.spawnSync([process.execPath, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
    assert.equal(r.exitCode, exit, r.stderr.toString() + r.stdout.toString().slice(-600));
    return r.stdout.toString();
  };
  const cli = resolve(import.meta.dir, "../../src/cli.ts");
  try {
    git("clone", "--shared", "--no-checkout", "--quiet", resolve(checkout), ".");
    git("checkout", "-q", "--detach", fix);
    run(["install", "--frozen-lockfile"]);
    const report = JSON.parse(run([cli, "capture", "--write", "--json"]));
    assert(report.improved);
    git("checkout", "-q", "--detach", tip);
    run(["install", "--frozen-lockfile"]);
    const css = fix === "43dd112";
    const expected = css ? 0 : 1;
    run([cli, "check"], expected);
    const r = JSON.parse(run([cli, "guard", "--json"], expected));
    if (css) {
      const snapshot: GuardFile = JSON.parse(readFileSync(join(cwd, ".tug/guard.json"), "utf8"));
      const edit = snapshot.claims[report.claim]?.result.joins[0]?.breaks[0];
      assert.equal(edit?.outcome, "detected");
      assert(edit?.with.includes("::highlight(dek-search)"));
      assert(edit.with.includes("#dek-search, .dek-panel-label"));
      git("checkout", `${fix}^`, "--", report.tests);
      run(["test", report.tests]);
      const weak = JSON.parse(run([cli, "guard", "--json"], 1));
      assert.equal(weak.changes[0].to, "survived");
    } else assert.match(r.changes[0].reasons[0], /cannot replay/);
    console.log(
      fix,
      report.target,
      r.changes[0].to,
      css ? "parent tests blocked" : "review required",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
