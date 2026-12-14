// Replay three pinned changes, including a negative control. Only disposable clones are edited.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const checkout = process.argv[2];
assert(checkout, "Usage: bun acceptance/dek/capture.ts <local dek checkout>");
const cli = resolve(import.meta.dir, "../../src/cli.ts");
const cases = [
  ["a8da6ca06737f26ae47890f76cf46a4f064d8114", "sandbox", "chromiumFailure", "survived"],
  ["a89f05f97a54f68b400d8945985d395c399d0c73", "pptx-plan", "strays", "survived"],
  [
    "081d535c61c39fc44c6a6dac703911d57c6d429c",
    "pptx-theme",
    "colorLeavesPicture",
    "baseline-failed",
  ],
] as const;
for (const [fix, name, symbol, before] of cases) {
  const cwd = mkdtempSync(join(tmpdir(), "tug-history-"));
  const test = `tests/core/${name}.test.ts`;
  const target = `src/core/${name}.ts#${symbol}`;
  const run = (cmd: string[], exit = 0) => {
    const result = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
    assert.equal(result.exitCode, exit, result.stderr.toString() + result.stdout.toString());
    return result.stdout.toString();
  };
  const tug = (args: string[], exit = 0) =>
    JSON.parse(run([process.execPath, cli, ...args, "--json"], exit));
  try {
    run(["git", "clone", "--shared", "--no-checkout", "--quiet", resolve(checkout), "."]);
    run(["git", "checkout", fix, "--", "src", "tests/helpers", test]);
    const gain = before === "survived";
    const report = tug(
      ["capture", "--fix", fix, "--target", target, "--tests", test, "--write"],
      gain ? 0 : 1,
    );
    assert.equal(report.before, before);
    assert.equal(report.after, "detected");
    assert.equal(report.improved, gain);
    assert.equal(report.written, gain);
    assert.equal(existsSync(join(cwd, report.ledger)), gain);
    if (gain) {
      assert.equal(tug(["check"]).ok, true);
      assert.equal(tug(["prove", report.claim]).claims[0].state, "held");
      assert.equal(tug(["guard", "--out", ".tug/baseline.json"]).ok, true);
      run(["git", "checkout", `${fix}^`, "--", test]);
      run([process.execPath, "test", test]);
      const guard = tug(["guard"], 1);
      assert.equal(guard.changes[0].change, "regressed");
      assert.equal(guard.changes[0].to, "survived");
    }
    console.log(
      JSON.stringify({
        fix,
        target,
        before,
        after: report.after,
        runs: report.testRuns,
        guard: gain ? "blocked after restoring parent tests" : "not written",
      }),
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
