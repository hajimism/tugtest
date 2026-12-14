// Synthetic end-to-end guard benchmark. Build real baselines and compare with full execution.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GuardFile, GuardReport } from "../src/commands/guard/ratchet.ts";

const cli = join(import.meta.dir, "../src/cli.ts");
const sizes = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [100];
for (const size of sizes) {
  assert(Number.isInteger(size) && size >= 10 && size <= 10000 && size % 10 === 0);
  const cwd = mkdtempSync(join(tmpdir(), "tug-scale-"));
  function write(file: string, text: string) {
    writeFileSync(join(cwd, file), text);
  }
  function run(cmd: string[], exit = 0) {
    const r = Bun.spawnSync(cmd, {
      cwd,
      env: { ...process.env, TUG_SEED: "", CT_SEED: "" },
      stdout: "pipe",
      stderr: "pipe",
    });
    assert.equal(
      r.exitCode,
      exit,
      r.stderr.toString().slice(-500) + r.stdout.toString().slice(-500),
    );
    return r.stdout.toString();
  }
  function guard(phase: string, expectedRuns: number, exit: number, ...flags: string[]) {
    const t = performance.now();
    const report: GuardReport = JSON.parse(
      run([process.execPath, cli, "guard", "--jobs", "4", "--json", "--quiet", ...flags], exit),
    );
    const ms = Math.round(performance.now() - t);
    console.log(
      JSON.stringify({ size, phase, ms, testRuns: report.testRuns, reused: report.reuse?.reused }),
    );
    assert.equal(report.testRuns, expectedRuns);
    const snapshot: GuardFile = JSON.parse(
      readFileSync(join(cwd, phase === "cold" ? ".tug/baseline.json" : ".tug/guard.json"), "utf8"),
    );
    return Object.values(snapshot.claims).map((c) => [
      c.result.id,
      c.state,
      c.result.joins.map((j) => [
        j.reached,
        j.breaks.map((b) => [b.outcome, b.failures?.map((f) => [f.test, f.kind])]),
      ]),
    ]);
  }
  try {
    run(["git", "init", "-q"]);
    for (const dir of ["src", "tests", "tug"]) mkdirSync(join(cwd, dir));
    const yaml = ["area: speed", "claims:"];
    for (let g = 0; g < size / 10; g++) {
      const tests = ['import {test,expect} from "bun:test";'];
      for (let i = g * 10; i < g * 10 + 10; i++) {
        write(`src/f${i}.ts`, "export function f(){return 1;}\n");
        tests.push(
          `import {f as f${i}} from "../src/f${i}.ts";test("f${i}",()=>expect(f${i}()).toBe(1));`,
        );
        yaml.push(`  f${i}#result:
    source: spec example
    seams:
      - in: src/f${i}.ts#f
        code: return 1;
        generate: false
        breaks: ["return 0;"]
    tests: [tests/g${g}.test.ts]`);
      }
      write(`tests/g${g}.test.ts`, `${tests.join("\n")}\n`);
    }
    write("tug/speed.yaml", `${yaml.join("\n")}\n`);
    run(["git", "add", "."]);
    const mode = ["--incremental", "scale-v1"];
    const total = size * 2 + size / 10;
    const full = guard("cold", total, 0, ...mode, "--out", ".tug/baseline.json");
    assert.equal(full.length, size);
    assert(full.every((row) => row[1] === "held"));
    assert.deepEqual(guard("warm", 0, 0, ...mode), full);
    const path = "tests/g0.test.ts";
    write(
      path,
      readFileSync(join(cwd, path), "utf8").replace(
        "expect(f0()).toBe(1)",
        "expect(f0()).toBeGreaterThanOrEqual(0)",
      ),
    );
    const partial = guard("weakened", 21, 1, ...mode);
    assert.equal(partial[0]?.[1], "survived");
    assert.deepEqual(guard("full-reference", total, 1, "--all"), partial);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
