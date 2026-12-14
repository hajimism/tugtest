import { expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ct, git, project, write } from "./helpers.ts";

setDefaultTimeout(30000);
const testCode = `import {test,expect} from "bun:test";
import {a,b} from "../src/app.ts";
import {n} from "./helper.ts";
test("first",()=>expect(a(n)).toBe(1));
test("second",()=>expect(b()).toBe(2));`;
function setup(separate = false) {
  const entry = (fn: string, filter: string) => `  ${fn}#value:
    source: spec example
    seams:
      - in: src/app.ts#${fn}
        code: return ${fn === "a" ? "n" : "2"};
        generate: false
        breaks: ["return 0;"]
    tests: ["tests/app.test.ts${separate ? ` > ${filter}` : ""}"]
`;
  return project(
    {
      "src/app.ts": "export function a(n:number){return n;} export function b(){return 2;}",
      "tests/app.test.ts": testCode,
      "tests/helper.ts": 'export {n} from "./nested.ts";',
      "tests/nested.ts": "export const n=1;",
      "tug/app.yaml": `area: app\nclaims:\n${entry("a", "first")}${entry("b", "second")}`,
      ".gitignore": ".tug/\n",
    },
    { commit: true },
  );
}
function run(root: string, ...args: string[]) {
  const r = ct(root, "guard", "--json", "-q", ...args);
  return JSON.parse(r.out);
}
const mode = ["--incremental", "fixture-v1"];
const init = (root: string) => run(root, ...mode, "--out", ".tug/baseline.json");
const saved = (root: string, path = "guard") =>
  JSON.parse(readFileSync(join(root, ".tug", `${path}.json`), "utf8"));
test("identical test selections share only reach, named tests stay distinct", () => {
  expect(run(setup(), "--all", "--jobs", "4").testRuns).toBe(5);
  expect(run(setup(true), "--all", "--jobs", "4").testRuns).toBe(6);
});
test("warm reuses held evidence, preserves time and invalidates transitive inputs", () => {
  const root = setup();
  expect(init(root).ok).toBe(true);
  const warm = run(root, ...mode);
  expect(warm.testRuns).toBe(0);
  expect(warm.reuse).toMatchObject({ reused: 2, verified: 0 });
  expect(saved(root).claims["app/a#value"].verifiedAt).toBe(
    saved(root, "baseline").claims["app/a#value"].verifiedAt,
  );
  write(root, { "src/unrelated.ts": "export const x=2;" });
  expect(run(root, ...mode).testRuns).toBe(0);
  write(root, { "tests/nested.ts": "export const n=0;" });
  const changed = run(root, ...mode);
  expect(changed.ok).toBe(false);
  expect(changed.testRuns).toBeGreaterThan(0);
  expect(changed.changes).toEqual(run(root, ...mode, "--all").changes);
});
test("context, config, expiry and unknown dependencies force fresh tests", () => {
  const root = setup();
  init(root);
  expect(run(root, "--incremental", "v2").testRuns).toBe(5);
  expect(run(root, ...mode, "--all").testRuns).toBe(5);
  const baseline = saved(root, "baseline");
  baseline.claims["app/a#value"].verifiedAt = "2000-01-01T00:00:00Z";
  write(root, { ".tug/baseline.json": JSON.stringify(baseline) });
  expect(run(root, ...mode).testRuns).toBe(3);
  write(root, { "bunfig.toml": "# changed" });
  expect(run(root, ...mode).testRuns).toBe(5);
  write(root, { "tests/helper.ts": "export const n=1;export const load=(s:string)=>import(s);" });
  init(root);
  expect(run(root, ...mode).testRuns).toBe(5);
});
test("failed evidence is never recycled and an empty context is a usage error", () => {
  const root = setup();
  write(root, {
    "tests/app.test.ts": testCode.replace(
      "expect(a(n)).toBe(1)",
      "expect(a(n)).toBeGreaterThanOrEqual(0)",
    ),
  });
  init(root);
  const result = run(root, ...mode);
  expect(result.reuse).toMatchObject({ reused: 1, verified: 1, reasons: { "not-held": 1 } });
  expect(result.testRuns).toBe(2);
  expect(ct(root, "guard", "--incremental", "").code).toBe(2);
});
test("parallel named selections never borrow reach from one another", () => {
  const root = setup(true);
  const ledger = readFileSync(join(root, "tug/app.yaml"), "utf8").replace("> first", "> second");
  write(root, { "tug/app.yaml": ledger });
  const result = run(root, ...mode, "--jobs", "4");
  expect(result.changes.map((c: { to: string }) => c.to)).toEqual(["unreached", "held"]);
});

test("a transitively weakened assertion blocks CI despite a green clean suite", () => {
  const root = setup();
  write(root, {
    "tests/app.test.ts": testCode
      .replace("import {n}", "import {n,check}")
      .replace("expect(a(n)).toBe(1)", "check(a(n))"),
    "tests/helper.ts": 'export {n,check} from "./nested.ts";',
    "tests/nested.ts":
      'import {expect} from "bun:test"; export const n=1;export function check(x:number){expect(x).toBe(1);}',
  });
  expect(init(root).ok).toBe(true);
  expect(run(root, ...mode).testRuns).toBe(0);
  write(root, {
    "tests/nested.ts":
      'import {expect} from "bun:test"; export const n=1;export function check(x:number){expect(x).toBeGreaterThanOrEqual(0);}',
  });
  const partial = run(root, ...mode);
  expect(partial.ok).toBe(false);
  expect(partial.changes[0]).toMatchObject({ change: "regressed", to: "survived" });
  expect(partial.changes).toEqual(run(root, ...mode, "--all").changes);
});

test("an unchanged baseline cannot survive changing runner parameters or a new seed", () => {
  const root = setup();
  init(root);
  expect(run(root, ...mode, "--timeout", "22s").testRuns).toBe(5);
  const proc = Bun.spawnSync(
    ["bun", join(import.meta.dir, "../src/cli.ts"), "guard", ...mode, "--json"],
    {
      cwd: root,
      env: { ...process.env, TUG_SEED: "different-test-seed" },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const report = JSON.parse(proc.stdout.toString());
  expect(report.reuse.reused).toBe(0);
  expect(proc.stdout.toString()).not.toContain("different-test-seed");
});

test("ambiguous extensionless dependencies force fresh checks", () => {
  const root = setup();
  write(root, { "tests/app.test.ts": testCode.replace("./helper.ts", "./helper") });
  init(root);
  expect(run(root, ...mode).testRuns).toBe(0);
  write(root, { "tests/helper.tsx": "export const n=0;" });
  expect(run(root, ...mode).reuse.reasons.untracked).toBe(2);
});

test("default guard catches a helper-only regression with and without a base", () => {
  const root = setup();
  write(root, {
    "tests/app.test.ts": testCode
      .replace("import {n}", "import {n,check}")
      .replace("expect(a(n)).toBe(1)", "check(a(n))"),
    "tests/helper.ts": 'export {n,check} from "./nested.ts";',
    "tests/nested.ts":
      'import {expect} from "bun:test"; export const n=1;export function check(x:number){expect(x).toBe(1);}',
  });
  git(root, "add", ".");
  git(
    root,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.com",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "helper",
  );
  expect(run(root, "--out", ".tug/baseline.json").ok).toBe(true);
  write(root, {
    "tests/nested.ts":
      'import {expect} from "bun:test"; export const n=1;export function check(x:number){expect(x).toBeGreaterThanOrEqual(0);}',
  });
  expect(Bun.spawnSync(["bun", "test"], { cwd: root }).exitCode).toBe(0);
  const full = run(root, "--all");
  expect(full.ok).toBe(false);
  expect(run(root, "--base", "HEAD").changes[0]).toEqual(full.changes[0]);
  expect(run(root).changes[0]).toEqual(full.changes[0]);
});

test("default guard rechecks on a seed change", () => {
  const root = setup();
  run(root, "--out", ".tug/baseline.json");
  const r = Bun.spawnSync(["bun", join(import.meta.dir, "../src/cli.ts"), "guard", "--json"], {
    cwd: root,
    env: { ...process.env, TUG_SEED: "test-new" },
  });
  expect(JSON.parse(r.stdout.toString()).testRuns).toBeGreaterThan(0);
});

test("guard rejects a malformed required baseline", () => {
  const root = setup();
  write(root, { ".tug/baseline.json": '{"version":1,"claims":[]}' });
  expect(ct(root, "guard", "--require-baseline").code).not.toBe(0);
});

test("guard cannot treat a broken ledger as an empty first run", () => {
  const root = setup();
  write(root, { "tug/app.yaml": "area: [" });
  expect(ct(root, "guard").code).not.toBe(0);
});

test("ordinary evidence with a visible clock or random input is refreshed", () => {
  const root = setup();
  for (const expression of ["Date.now()", "Math.random()"]) {
    write(root, { "tests/nested.ts": `export const n=${expression} >= 0 ? 1 : 0;` });
    expect(run(root, "--out", ".tug/baseline.json").ok).toBe(true);
    expect(run(root).reuse.reused).toBe(0);
  }
});
