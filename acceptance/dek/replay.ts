// Replay a historical fix with the parent and fixed tests on identical production code.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { FindResult } from "../../src/commands/find/candidates.ts";

const fix = "a8da6ca06737f26ae47890f76cf46a4f064d8114";
const file = "tests/core/sandbox.test.ts";
const symbol = "src/core/sandbox.ts#launchLines";
const path = process.argv[2];
assert(path, "Usage: bun acceptance/dek/replay.ts <local dek checkout>");
const dek = resolve(path);
const root = mkdtempSync(join(tmpdir(), "tug-replay-"));
function run(cmd: string[], stdin?: Uint8Array) {
  const r = Bun.spawnSync(cmd, {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
    ...(stdin ? { stdin } : {}),
  });
  assert.equal(r.exitCode, 0, r.stderr.toString() || r.stdout.toString());
  return r.stdout;
}
try {
  const git = ["git", "-C", dek];
  run(["tar", "-xf", "-"], run([...git, "archive", fix, "src", "tests/helpers", file]));
  run(["git", "init", "-q"]);
  for (const [revision, expected] of [
    [`${fix}^`, "survived"],
    [fix, "detected"],
  ] as const) {
    writeFileSync(join(root, file), run([...git, "show", `${revision}:${file}`]));
    run(["git", "add", "."]);
    run([process.execPath, "test", file]);
    const result: FindResult = JSON.parse(
      run([
        process.execPath,
        resolve(import.meta.dir, "../../src/cli.ts"),
        "find",
        symbol,
        "--tests",
        file,
        "--json",
        "-q",
      ]).toString(),
    );
    assert.equal(result.testFiles, 1);
    assert.deepEqual(result.failingFiles, []);
    const breaks = result.targets.flatMap((t) => t.candidates.flatMap((c) => c.breaks));
    const bypass = breaks.filter(
      (b) => b.kind === "replace-call" && b.replaces.startsWith("Bun.stripANSI("),
    );
    assert.equal(bypass.length, 1, "expected one automatically generated stripANSI bypass");
    const b = bypass[0];
    assert(b);
    assert.equal(b.outcome, expected);
    if (expected === "detected") {
      assert.equal(b.runs, 2);
      assert(
        b.failures?.some(
          (f) => f.kind === "assertion" && f.test.includes("ignores terminal colors"),
        ),
      );
    }
    console.log(
      JSON.stringify({
        tests: revision,
        baseline: "pass",
        outcome: b.outcome,
        confirmationRuns: b.runs,
        testRuns: result.testRuns,
        ms: result.ms,
      }),
    );
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
