// One real CLI session. A passing currency check must not hide lost boundary coverage.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cwd = mkdtempSync(join(tmpdir(), "tug-split-"));
function run(cmd: string[], expected = 0) {
  const p = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
  assert.equal(p.exitCode, expected, p.stderr.toString() + p.stdout.toString());
  return p.stdout.toString().trim();
}
const tug = [process.execPath, join(import.meta.dir, "../src/cli.ts")];
function tests(n: number, currency = true) {
  writeFileSync(
    join(cwd, "order.test.ts"),
    `import {test,expect} from "bun:test";
import {shipping} from "./order";
test("free shipping",()=>expect(shipping(${n}).fee).toBe(0));
${currency ? 'test("currency",()=>expect(shipping(101).currency).toBe("USD"));' : ""}`,
  );
}
function snapshot(fixed: boolean) {
  writeFileSync(
    join(cwd, "order.ts"),
    `export function shipping(n:number){return {fee:n${fixed ? ">=" : ">"}100?0:5,currency:"${fixed ? "USD" : "usd"}"}}`,
  );
  tests(fixed ? 100 : 101, fixed);
  run(["git", "add", "order.ts", "order.test.ts"]);
  run([
    "git",
    "-c",
    "user.name=Demo",
    "-c",
    "user.email=t@example.org",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    fixed ? "fix: shipping threshold and currency" : "initial",
  ]);
}
try {
  run(["git", "init", "-q"]);
  snapshot(false);
  snapshot(true);
  console.log(
    "1. One fix changed two behaviors. Replaying both together initially fails two tests.",
  );
  const combined = JSON.parse(run([...tug, "capture", "--json", "--write"]));
  assert.equal(combined.witnesses.length, 2);
  run([...tug, "guard", "--out", ".tug/baseline.json"]);
  tests(101);
  run([process.execPath, "test"]);
  console.log("2. Change the boundary test input from 100 to 101. Ordinary tests pass.");
  const warning = JSON.parse(run([...tug, "guard", "--json"]));
  assert.deepEqual(warning.witnessLosses, [
    { id: combined.claim, lost: ["free shipping"], current: ["currency"] },
  ]);
  console.log(
    "   Combined replay still fails on currency. Guard warns that free shipping stopped failing.",
  );
  tests(100);
  console.log("3. Return to the fix and save each edit separately.");
  console.log(run([...tug, "capture", "--split", "--write"]));
  run([...tug, "guard", "--out", ".tug/baseline.json"]);
  tests(101);
  console.log("4. Repeat the same test change.");
  const blocked = JSON.parse(run([...tug, "guard", "--json"], 1));
  const failures = blocked.changes.filter((c: { change: string }) => c.change === "regressed");
  assert.equal(failures.length, 1);
  assert.deepEqual(failures[0].replay.previousWitnesses, ["free shipping"]);
  console.log(
    `   BLOCKED · ${failures[0].reasons[0]}\n   Previously caught by: ${failures[0].replay.previousWitnesses.join(", ")}`,
  );
  tests(100);
  run([...tug, "guard", "--all"]);
  console.log("5. Restore the boundary input. All checks pass.");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
