import { expect, test } from "bun:test";
import { judge } from "../src/runtime/judge.ts";
import type { Case, RunResult } from "../src/runtime/report.ts";
import { ct, project, write } from "./helpers.ts";

function run(changes: Partial<Case> = {}): RunResult {
  return {
    cases: [
      {
        file: "one.test.ts",
        path: ["checkout"],
        status: "fail",
        kind: "assertion",
        ms: 1,
        ...changes,
      },
    ],
    unloaded: [],
    exitCode: 1,
    killed: false,
    ms: 5,
    tail: "",
  };
}
function pair(a: RunResult, b: RunResult) {
  let count = 0;
  return judge(async () => (count++ === 0 ? a : b), 10);
}
test("a missing test file invalidates even a concurrent assertion failure", async () => {
  const missing = { ...run(), unloaded: ["two.test.ts"] };
  expect((await pair(missing, missing)).outcome).toBe("error");
  expect((await pair(run(), missing)).outcome).toBe("error");
});
test("confirmation distinguishes files, path components and failure kinds", async () => {
  for (const second of [run({ file: "two.test.ts" }), run({ kind: "exception" })]) {
    expect((await pair(run(), second)).outcome).toBe("unstable");
  }
  expect((await pair(run({ path: ["a > b"] }), run({ path: ["a", "b"] }))).outcome).toBe(
    "unstable",
  );
});
test("an exception without an assertion is inconclusive", async () => {
  const thrown = run({ kind: "exception" });
  expect(await pair(thrown, thrown)).toMatchObject({ outcome: "error", runs: 2 });
});
test("assertions can change messages and order", async () => {
  const a = run(),
    b = run({ message: "changed" });
  a.cases.push(...run({ file: "two.test.ts" }).cases);
  b.cases.unshift(...run({ file: "two.test.ts" }).cases);
  expect(await pair(a, b)).toMatchObject({ outcome: "detected", runs: 2 });
});

test("an incidental exception in a fast file cannot hide a slower assertion", async () => {
  const { runFailFast } = await import("../src/commands/find/reach.ts");
  const checked: string[] = [];
  const result = await runFailFast(
    async (_, files) => {
      const file = files[0] as string;
      checked.push(file);
      return run({ file, kind: file === "fast" ? "exception" : "assertion" });
    },
    ".",
    ["fast", "slow", "unused"],
  );
  expect(checked).toEqual(["fast", "slow"]);
  expect(result.cases.map((c) => c.file)).toEqual(["slow"]);
  expect(result.ms).toBe(10);
});

test("guard blocks a held claim when its test only crashes", () => {
  const root = project(
    {
      "src/greet.ts": 'export function greet(){return "hi";}',
      "tests/greet.test.ts":
        'import {expect,test} from "bun:test";import {greet} from "../src/greet";test("greets",()=>expect(greet()).toBe("hi"));',
      "tug/app.yaml": `area: app
claims:
  greet#hi:
    text: Greets users
    source: impl
    seams:
      - in: src/greet.ts#greet
        code: return "hi";
    tests: [tests/greet.test.ts > greets]
`,
    },
    { commit: true },
  );
  expect(ct(root, "guard", "--out", ".tug/baseline.json").code).toBe(0);
  write(root, {
    "tests/greet.test.ts":
      'import {expect,test} from "bun:test";import {greet} from "../src/greet";test("greets",()=>expect(greet().length).toBe(2));',
  });
  const result = ct(root, "guard", "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.out).changes[0]).toMatchObject({
    change: "regressed",
    from: "held",
    to: "undetermined",
  });
  expect(result.out).toContain("exception without an assertion failure");
}, 15000);
