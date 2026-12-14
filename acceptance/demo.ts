// A self-checking first run. No network, global CLI, ledger or existing project needed.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FindResult } from "../src/commands/find/candidates.ts";
import { formatFind } from "../src/commands/find/format.ts";

const root = mkdtempSync(join(tmpdir(), "tug-demo-"));
const source = `export function checkout(qty: number, save: (amount: number) => void, mail: (amount: number) => void) {
  const amount = qty * 120;
  save(amount);
  mail(amount);
  return amount;
}`;
function suite(extra: string) {
  return `import {test,expect,mock} from "bun:test";
import {checkout} from "./order";
test("checkout",()=>{
  const save = mock(), mail = mock();
  expect(checkout(3,save,mail)).toBe(360);
  expect(save).toHaveBeenCalledWith(360);
  ${extra}
});`;
}
function run(...cmd: string[]) {
  const p = Bun.spawnSync(cmd, { cwd: root, stdout: "pipe", stderr: "pipe" });
  assert.equal(p.exitCode, 0, p.stderr.toString() || p.stdout.toString());
  return p.stdout.toString();
}
const write = (file: string, text: string) => writeFileSync(join(root, file), text);
try {
  run("git", "init", "-q");
  write("order.ts", source);
  console.log(source);
  for (const extra of ["", "expect(mail).toHaveBeenCalledWith(360);"]) {
    write("order.test.ts", suite(extra));
    run("git", "add", ".");
    run(process.execPath, "test", "order.test.ts");
    console.log(
      extra ? `\nAfter adding ${extra}` : "\nBefore • check return value and saved amount",
    );
    console.log("Ordinary test passed.");
    const r: FindResult = JSON.parse(
      run(
        process.execPath,
        join(import.meta.dir, "../src/cli.ts"),
        "find",
        "order.ts#checkout",
        "--json",
        "-q",
      ),
    );
    assert.deepEqual(r.failingFiles, []);
    const mail = r.targets[0]?.candidates.find((c) => c.code === "mail(amount);");
    assert.equal(mail?.state, extra ? "detected" : "survived");
    console.log(formatFind(r));
  }
  write("order.ts", source.replace("qty * 120", "360"));
  run(process.execPath, "test", "order.test.ts");
  console.log(
    "\nLimit • a constant 360 still passes. Try a second quantity to check the calculation.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
