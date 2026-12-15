// Verify the published agent instructions against a disposable two-commit project.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cli = resolve("../src/cli.ts");
const cwd = mkdtempSync(join(tmpdir(), "tug-docs-"));
const run = (program, ...args) => execFileSync(program, args, { cwd, encoding: "utf8" });
function snapshot(op, value, message) {
  writeFileSync(join(cwd, "order.ts"),
    `export function shipping(total: number) { return total ${op} 100 ? 0 : 5; }\n`);
  writeFileSync(join(cwd, "order.test.ts"), `import { expect, test } from "bun:test";
import { shipping } from "./order";
test("free shipping", () => expect(shipping(${value})).toBe(0));
`);
  run("git", "add", ".");
  run("git", "-c", "user.name=Demo", "-c", "user.email=demo@example.org",
    "-c", "commit.gpgsign=false", "commit", "-qm", message);
}
function instructions(prefix) {
  const page = readFileSync("dist/" + prefix + "workflows/fix-a-bug/index.md", "utf8");
  const commands = [...page.matchAll(/```sh\n([\s\S]*?)\n```/g)]
    .flatMap(([, text]) => text.split(/\n| && /));
  const example = JSON.parse(page.match(/```json\n([\s\S]*?)\n```/)[1]);
  return { commands, example };
}
try {
  const { commands, example } = instructions("");
  assert.deepEqual(instructions("ja/"), { commands, example });
  run("git", "init", "-q");
  snapshot(">", 101, "Initial calculation");
  snapshot(">=", 100, "fix: free shipping at 100");
  const results = commands.map((command) => {
    const [program, ...args] = command.split(" ");
    assert.equal(program, "tug");
    return JSON.parse(run("bun", cli, ...args));
  });
  const [preview, saved, check, guard] = results;
  assert.equal(preview.written, false);
  for (const [key, expected] of Object.entries(example)) assert.equal(preview[key], expected, key);
  assert.equal(saved.written, true);
  assert.equal(check.ok, true);
  assert.equal(guard.ok, true);
  console.log("Verified both language versions of the capture → check → guard workflow.");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
