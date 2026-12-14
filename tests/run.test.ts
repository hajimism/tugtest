import { describe, expect, test } from "bun:test";
import { chmodSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseTest } from "../src/ledger/schema.ts";
import { detectRunnerForFile } from "../src/runtime/detect.ts";
import { failureKind, parseJestJson, parseJunit } from "../src/runtime/report.ts";
import { buildRunnerCommand, invocations, runTests } from "../src/runtime/runner.ts";
import { project } from "./helpers.ts";

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="5">
  <testsuite name="tests/a.test.ts" file="tests/a.test.ts" tests="5">
    <testsuite name="outer" file="tests/a.test.ts" line="2" tests="5">
      <testsuite name="inner" file="tests/a.test.ts" line="3" tests="1">
        <testcase name="asserts" classname="inner &gt; outer" time="0.000673" file="tests/a.test.ts" line="4" assertions="1">
          <failure type="AssertionError" message="expect(received).toBe(expected)&#10;&#10;Expected: 2&#10;Received: 1&#10;">AssertionError: expect(received).toBe(expected)</failure>
        </testcase>
      </testsuite>
      <testcase name="throws" classname="outer" time="0.001058" file="tests/a.test.ts" line="6" assertions="0">
        <failure type="TypeError" message="Promise<User> => live is not a function">TypeError</failure>
      </testcase>
      <testcase name="times out" classname="outer" time="0.05" file="tests/a.test.ts" line="7" assertions="0">
        <failure type="TimeoutError" message="test timed out" />
      </testcase>
      <testcase name="waits" classname="outer" time="0.003" file="tests/a.test.ts" line="8" assertions="0">
        <failure type="Error" message="waitForFunction: Timeout 10000ms exceeded.">Error: waitForFunction: Timeout 10000ms exceeded.</failure>
      </testcase>
      <testcase name="passes" classname="outer" time="0.000008" file="tests/a.test.ts" line="9" assertions="0" />
    </testsuite>
  </testsuite>
</testsuites>`;

describe("parseJunit", () => {
  test("reads describes, status, and messages even when attributes contain > or =>", () => {
    expect(parseJunit(XML)).toEqual([
      {
        file: "tests/a.test.ts",
        path: ["outer", "inner", "asserts"],
        status: "fail",
        kind: "assertion",
        message: "expect(received).toBe(expected)\n\nExpected: 2\nReceived: 1",
        ms: 1,
      },
      {
        file: "tests/a.test.ts",
        path: ["outer", "throws"],
        status: "fail",
        kind: "exception",
        message: "TypeError: Promise<User> => live is not a function",
        ms: 1,
      },
      {
        file: "tests/a.test.ts",
        path: ["outer", "times out"],
        status: "fail",
        kind: "timeout",
        message: "TimeoutError: test timed out",
        ms: 50,
      },
      {
        file: "tests/a.test.ts",
        path: ["outer", "waits"],
        status: "fail",
        kind: "timeout",
        message: "Error: waitForFunction: Timeout 10000ms exceeded.",
        ms: 3,
      },
      { file: "tests/a.test.ts", path: ["outer", "passes"], status: "pass", ms: 0 },
    ]);
  });
});

describe("failureKind", () => {
  test("tells an assertion from an exception from a wait that ran out", () => {
    expect(failureKind("AssertionError", "expect(x).toBe(y)")).toBe("assertion");
    expect(failureKind("TypeError", "x is not a function")).toBe("exception");
    expect(failureKind("TimeoutError", "test timed out")).toBe("timeout");
    expect(failureKind("Error", "page.waitForSelector: Timeout 5000ms exceeded")).toBe("timeout");
    expect(failureKind("Error", "timed out waiting for the server")).toBe("timeout");
  });
});

describe("invocations", () => {
  test("scopes named test patterns per file so cross-file same-named tests never collide", () => {
    const refs = ["a.test.ts > d > one", "./a.test.ts > d > two", "b.test.ts", "c.test.ts > x"].map(
      parseTest,
    );
    expect(invocations(refs)).toEqual([
      { files: ["./a.test.ts"], pattern: "^(?:d one|d two)( |$)" },
      { files: ["./c.test.ts"], pattern: "^(?:x)( |$)" },
      { files: ["./b.test.ts"] },
    ]);
  });

  test("a file named whole and by test runs whole", () => {
    const refs = ["a.test.ts > d > one", "a.test.ts"].map(parseTest);
    expect(invocations(refs)).toEqual([{ files: ["./a.test.ts"] }]);
  });

  test("regex characters in names are escaped", () => {
    expect(invocations([parseTest("a.test.ts > f(x) [ok]?")])[0]?.pattern).toBe(
      "^(?:f\\(x\\) \\[ok\\]\\?)( |$)",
    );
  });
});

describe("runTests", () => {
  const root = project({
    "tests/a.test.ts": `import { describe, expect, test } from "bun:test";
describe("d", () => {
  test("one", () => expect(1).toBe(1));
  test("two", () => expect(1).toBe(2));
  test("other", () => expect(1).toBe(1));
});
`,
    "tests/broken.test.ts": `import "../nope.ts";\nimport { test } from "bun:test";\ntest("x", () => {});\n`,
  });
  const opts = { timeoutMs: 60_000, env: {}, scratch: join(root, ".scratch") };

  test("only the named tests are selected", async () => {
    const r = await runTests(root, [parseTest("tests/a.test.ts > d > one")], opts);
    expect(r.cases.map((c) => c.path.join(" > "))).toEqual(["d > one"]);
    expect(r.cases[0]?.status).toBe("pass");
    expect(readdirSync(opts.scratch).filter((f) => f.startsWith("report-"))).toEqual([]);
  });

  test("a describe's name selects every test under it", async () => {
    const r = await runTests(root, [parseTest("tests/a.test.ts > d")], opts);
    expect(r.cases.map((c) => [c.path.at(-1), c.status])).toEqual([
      ["one", "pass"],
      ["two", "fail"],
      ["other", "pass"],
    ]);
  });

  test("a test file that fails to load is reported as such", async () => {
    const r = await runTests(root, [parseTest("tests/broken.test.ts > x")], opts);
    expect(r.cases).toEqual([]);
    expect(r.unloaded).toEqual(["tests/broken.test.ts"]);
  });
});

describe("multi-runner support (vitest, jest, playwright)", () => {
  test("parseJunit handles Vitest and Playwright XML shapes and resolves subpackage baseDir", () => {
    const vitestXml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="vitest tests" tests="2">
  <testsuite name="tests/unit/a.test.ts" tests="2">
    <testcase classname="tests/unit/a.test.ts" name="math &gt; adds" time="0.012" />
    <testcase classname="tests/unit/a.test.ts" name="math &gt; fails" time="0.004">
      <failure type="AssertionError" message="expected 1 to be 2">AssertionError: expected 1 to be 2</failure>
    </testcase>
  </testsuite>
</testsuites>`;
    expect(parseJunit(vitestXml, { baseDir: "apps/pub" })).toEqual([
      { file: "apps/pub/tests/unit/a.test.ts", path: ["math", "adds"], status: "pass", ms: 12 },
      {
        file: "apps/pub/tests/unit/a.test.ts",
        path: ["math", "fails"],
        status: "fail",
        kind: "assertion",
        message: "expected 1 to be 2",
        ms: 4,
      },
    ]);

    const pwXml = `<testsuites>
  <testsuite name="login.spec.ts" tests="1">
    <testcase name="auth › logs in" classname="e2e/login.spec.ts" time="0.250" />
  </testsuite>
</testsuites>`;
    expect(parseJunit(pwXml)).toEqual([
      { file: "e2e/login.spec.ts", path: ["auth", "logs in"], status: "pass", ms: 250 },
    ]);
  });

  test("parseJestJson converts Jest --json output into Case records", () => {
    const root = "/repo";
    const json = JSON.stringify({
      testResults: [
        {
          name: "/repo/tests/sum.test.ts",
          status: "failed",
          assertionResults: [
            {
              ancestorTitles: ["sum"],
              title: "adds",
              status: "passed",
              duration: 5,
              failureMessages: [],
            },
            {
              ancestorTitles: ["sum"],
              title: "subtracts",
              status: "failed",
              duration: 9,
              failureMessages: ["Error: expect(received).toBe(expected)\nExpected: 1\nReceived: 2"],
            },
            {
              ancestorTitles: ["sum"],
              title: "pending",
              status: "pending",
              duration: 0,
              failureMessages: [],
            },
          ],
        },
      ],
    });
    expect(parseJestJson(json, root)).toEqual([
      { file: "tests/sum.test.ts", path: ["sum", "adds"], status: "pass", ms: 5 },
      {
        file: "tests/sum.test.ts",
        path: ["sum", "subtracts"],
        status: "fail",
        kind: "assertion",
        message: "expect(received).toBe(expected)\nExpected: 1\nReceived: 2",
        ms: 9,
      },
      { file: "tests/sum.test.ts", path: ["sum", "pending"], status: "skip", ms: 0 },
    ]);
  });

  test("detectRunnerForFile resolves per-file runner and subpackage cwd in monorepos", () => {
    const root = project({
      "package.json": JSON.stringify({ scripts: { test: "bun test" } }),
      "tests/root.test.ts": 'import { test } from "bun:test";\ntest("x", () => {});\n',
      "apps/web/package.json": JSON.stringify({ devDependencies: { vitest: "^3.0.0" } }),
      "apps/web/tests/ui.test.ts": 'import { it } from "vitest";\nit("y", () => {});\n',
      "e2e/package.json": JSON.stringify({ devDependencies: { "@playwright/test": "^1.50.0" } }),
      "e2e/app.spec.ts": 'import { test } from "@playwright/test";\ntest("z", () => {});\n',
      "packages/legacy/package.json": JSON.stringify({ devDependencies: { jest: "^29.0.0" } }),
      "packages/legacy/sum.test.ts":
        'import { test } from "@jest/globals";\ntest("w", () => {});\n',
    });

    expect(detectRunnerForFile(root, "tests/root.test.ts")).toEqual({ runner: "bun", baseDir: "" });
    expect(detectRunnerForFile(root, "apps/web/tests/ui.test.ts")).toEqual({
      runner: "vitest",
      baseDir: "apps/web",
    });
    expect(detectRunnerForFile(root, "e2e/app.spec.ts")).toEqual({
      runner: "playwright",
      baseDir: "e2e",
    });
    expect(detectRunnerForFile(root, "packages/legacy/sum.test.ts")).toEqual({
      runner: "jest",
      baseDir: "packages/legacy",
    });
  });

  test("runTests executes local vitest, jest, and playwright binaries end-to-end", async () => {
    const root = project({
      "apps/web/package.json": JSON.stringify({ devDependencies: { vitest: "^3.0.0" } }),
      "apps/web/tests/ui.test.ts": 'import { it } from "vitest";\nit("renders", () => {});\n',
      "apps/web/node_modules/.bin/vitest": `#!/usr/bin/env bun
import { writeFileSync } from "node:fs";
const outArg = process.argv.find((a) => a.startsWith("--outputFile="))?.slice("--outputFile=".length);
if (outArg) {
  writeFileSync(outArg, '<testsuites><testsuite name="tests/ui.test.ts"><testcase classname="tests/ui.test.ts" name="renders" time="0.005" /></testsuite></testsuites>');
}
`,
      "packages/legacy/package.json": JSON.stringify({ devDependencies: { jest: "^29.0.0" } }),
      "packages/legacy/sum.test.ts":
        'import { test } from "@jest/globals";\ntest("adds", () => {});\n',
      "packages/legacy/node_modules/.bin/jest": `#!/usr/bin/env bun
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
const outArg = process.argv.find((a) => a.startsWith("--outputFile="))?.slice("--outputFile=".length);
if (outArg) {
  writeFileSync(outArg, JSON.stringify({
    testResults: [{
      name: resolve(process.cwd(), "sum.test.ts"),
      status: "passed",
      assertionResults: [{ ancestorTitles: [], title: "adds", status: "passed", duration: 3, failureMessages: [] }],
    }],
  }));
}
`,
      "e2e/package.json": JSON.stringify({ devDependencies: { "@playwright/test": "^1.50.0" } }),
      "e2e/app.spec.ts": 'import { test } from "@playwright/test";\ntest("loads", () => {});\n',
      "e2e/node_modules/.bin/playwright": `#!/usr/bin/env bun
import { writeFileSync } from "node:fs";
const out = process.env.PLAYWRIGHT_JUNIT_OUTPUT_NAME;
if (out) {
  writeFileSync(out, '<testsuites><testsuite name="app.spec.ts"><testcase classname="app.spec.ts" name="loads" time="0.02" /></testsuite></testsuites>');
}
`,
    });
    for (const bin of [
      "apps/web/node_modules/.bin/vitest",
      "packages/legacy/node_modules/.bin/jest",
      "e2e/node_modules/.bin/playwright",
    ]) {
      chmodSync(join(root, bin), 0o755);
    }

    const scratch = join(root, ".scratch");
    const vRes = await runTests(root, [parseTest("apps/web/tests/ui.test.ts")], {
      timeoutMs: 30_000,
      env: {},
      scratch,
      runner: "auto",
    });
    expect(vRes.exitCode).toBe(0);
    expect(vRes.cases).toEqual([
      { file: "apps/web/tests/ui.test.ts", path: ["renders"], status: "pass", ms: 5 },
    ]);

    const jRes = await runTests(root, [parseTest("packages/legacy/sum.test.ts")], {
      timeoutMs: 30_000,
      env: {},
      scratch,
      runner: "auto",
    });
    expect(jRes.exitCode).toBe(0);
    expect(jRes.cases).toEqual([
      { file: "packages/legacy/sum.test.ts", path: ["adds"], status: "pass", ms: 3 },
    ]);

    const pRes = await runTests(root, [parseTest("e2e/app.spec.ts")], {
      timeoutMs: 30_000,
      env: {},
      scratch,
      runner: "auto",
    });
    expect(pRes.exitCode).toBe(0);
    expect(pRes.cases).toEqual([
      { file: "e2e/app.spec.ts", path: ["loads"], status: "pass", ms: 20 },
    ]);

    // buildRunnerCommand includes the right flags for each runner
    expect(buildRunnerCommand("vitest", { files: ["./a.test.ts"] }, "/tmp/r.xml")).toContain(
      "--outputFile=/tmp/r.xml",
    );
    expect(buildRunnerCommand("jest", { files: ["./a.test.ts"] }, "/tmp/r.json")).toContain(
      "--json",
    );
    expect(buildRunnerCommand("playwright", { files: ["./a.spec.ts"] }, "/tmp/r.xml")).toContain(
      "--reporter=junit",
    );
  });
});

test("a source excerpt in a stack trace is not assertion evidence", () => {
  expect(failureKind("TypeError", "Cannot read x\n> 3 | expect(value.x).toBe(1)")).toBe(
    "exception",
  );
  expect(failureKind("Error", "Oops\n  expect(value.x).toBe(1)")).toBe("exception");
});

test("an expected string containing timed out does not make an assertion a runner timeout", () => {
  expect(
    failureKind("AssertionError", 'expect(received).toBe(expected)\nExpected: "timed out"'),
  ).toBe("assertion");
});
