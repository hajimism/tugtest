// Exercise the actual CLI on a two-commit project, including the later regression.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cwd = mkdtempSync(join(tmpdir(), "tug-shipping-"));
const cli = join(import.meta.dir, "../src/cli.ts");
function run(cmd: string[], expected = 0) {
  const p = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
  assert.equal(p.exitCode, expected, p.stderr.toString() + p.stdout.toString());
  return p.stdout.toString().trim();
}
function snapshot(op: string, value: number, subject: string) {
  writeFileSync(
    join(cwd, "order.ts"),
    `export function shipping(total: number) { return total ${op} 100 ? 0 : 5; }\n`,
  );
  writeFileSync(
    join(cwd, "order.test.ts"),
    `import {expect,test} from "bun:test";
import {shipping} from "./order";
test("free shipping",()=>expect(shipping(${value})).toBe(0));\n`,
  );
  run(["git", "add", "order.ts", "order.test.ts"]);
  run([
    "git",
    "-c",
    "user.name=Demo",
    "-c",
    "user.email=demo@example.org",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    subject,
  ]);
}
try {
  run(["git", "init", "-q"]);
  snapshot(">", 101, "Initial shipping calculation");
  snapshot(">=", 100, "fix: orders of exactly 100 also ship free");
  console.log("1. The old test used 101. The new test exercises the boundary at 100.");
  const result = JSON.parse(run([process.execPath, cli, "capture", "--write", "--json"]));
  assert.equal(result.improved, true);
  console.log(
    `   Restoring > instead of >=   ${result.before} → ${result.after}\n\n${result.yaml}`,
  );
  run([process.execPath, cli, "check"]);
  run([process.execPath, cli, "guard", "--out", ".tug/baseline.json"]);
  run(["git", "checkout", "HEAD^", "--", "order.test.ts"]);
  run([process.execPath, "test", "order.test.ts"]);
  console.log(
    "2. Restore only the old test. The shipping fix is still present. Ordinary tests pass.",
  );
  const blocked = run([process.execPath, cli, "guard"], 1);
  assert.match(blocked, /historical regression/);
  console.log(blocked);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
