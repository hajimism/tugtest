import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { GuardFile } from "../src/commands/guard/ratchet.ts";
import { ct, git, project, write } from "./helpers.ts";

setDefaultTimeout(30000);

const source = "src/price.ts",
  tests = "tests/price.test.ts";
const code = "export function shipping(amount: number) { return amount >= 100 ? 0 : 5; }";
const old = code.replace(">=", ">");
const suite = (value: number) => `import {expect,test} from "bun:test";
import {shipping} from "../src/price";
test("shipping",()=>expect(shipping(${value})).toBe(0));`;
function commit(root: string) {
  git(root, "add", "-A");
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
    "fix: free shipping at the threshold",
  );
}
function fixture(before: string | null = suite(101), after = suite(100), prior = old) {
  const root = project(
    { [source]: prior, ...(before === null ? {} : { [tests]: before }) },
    { commit: true },
  );
  write(root, { [source]: code, [tests]: after });
  commit(root);
  return root;
}
const capture = (root: string, ...args: string[]) =>
  ct(root, "capture", "--fix", "HEAD", "--json", ...args);
test("preview, write, prove and guard a real inverse without touching tracked files", () => {
  const root = fixture();
  const preview = capture(root);
  expect(preview.code).toBe(0);
  const report = JSON.parse(preview.out);
  expect(report).toMatchObject({
    version: 1,
    status: "verified",
    before: "survived",
    improved: true,
    testRuns: 8,
    after: "detected",
    witnesses: ["shipping"],
    target: "src/price.ts#shipping",
    written: false,
  });
  expect(report.fix).toBe(git(root, "rev-parse", "HEAD").trim());
  expect(git(root, "status", "--porcelain")).toBe("");
  const saved = capture(root, "--write");
  expect(saved.code).toBe(0);
  const path = join(root, report.ledger);
  const yaml = readFileSync(path, "utf8");
  expect(yaml).toContain(`defect ${report.fix}`);
  expect(yaml).toContain("amount > 100");
  expect(capture(root, "--write").code).toBe(2);
  expect(readFileSync(path, "utf8")).toBe(yaml);
  expect(ct(root, "check").code).toBe(0);
  expect(ct(root, "prove", report.claim).code).toBe(0);
  expect(ct(root, "guard", "--out", ".tug/baseline.json").code).toBe(0);
  write(root, { [tests]: suite(101) });
  const regression = ct(root, "guard");
  expect(regression.code).toBe(1);
  expect(regression.out).toContain("survived twice");
  expect(readFileSync(join(root, source), "utf8")).toBe(code);
});
test("never write on a surviving regression, broken baseline, or exception", () => {
  for (const [root, after] of [
    [fixture(suite(101), suite(102)), "survived"],
    [fixture(suite(101), suite(99)), "baseline-failed"],
    [
      fixture(
        suite(101),
        suite(100),
        old.replace("return", "if (amount === 100) throw Error('oops'); return"),
      ),
      "error",
    ],
  ] as const) {
    const result = capture(root, "--write");
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out)).toMatchObject({ status: "unconfirmed", after, written: false });
    expect(existsSync(join(root, "tug"))).toBe(false);
  }
});
test("a new test file has no parent evidence", () => {
  const result = capture(fixture(null));
  expect(result.code).toBe(0);
  expect(JSON.parse(result.out).before).toBe("absent");
});
test("reject ambiguous symbols, allow explicit selection and reject local drift", () => {
  const root = fixture(suite(102), suite(101));
  write(root, { [source]: `${code}\nexport function other(){return 1;}` });
  commit(root);
  write(root, {
    [source]: `${old}\nexport function other(){return 2;}`,
    [tests]: suite(100).replace("toBe(0)", "toBe(5)"),
  });
  commit(root);
  const ambiguous = capture(root);
  expect(ambiguous.code).toBe(2);
  expect(ambiguous.out).toContain("--target");
  expect(capture(root, "--target", `${source}#shipping`).code).toBe(0);
  write(root, { [tests]: suite(102) });
  expect(capture(root, "--target", `${source}#shipping`, "--write").code).toBe(2);
  expect(readdirSync(root)).not.toContain("tug");
});

test("a captured defect is enforced on first guard and its exact edit is pinned", () => {
  const root = fixture(null);
  const saved = JSON.parse(capture(root, "--write").out);
  expect(saved.written).toBe(true);
  write(root, { [tests]: suite(101) });
  const first = ct(root, "guard", "--json");
  expect(first.code).toBe(1);
  expect(first.out).toContain("historical regression");
  write(root, {
    [tests]: suite(100),
    [saved.ledger]: saved.yaml.replace("amount > 100", "amount > 200"),
  });
  expect(ct(root, "check").out).toContain("E108");
  expect(ct(root, "prove").code).toBe(2);
  expect(ct(root, "guard").code).toBe(1);
});
test("an existing detection is reported separately from a new one", () => {
  const root = fixture(suite(100), `${suite(100)}\n`);
  const r = capture(root);
  expect(JSON.parse(r.out)).toMatchObject({
    before: "detected",
    after: "detected",
    improved: false,
  });
});
test("a parent test incompatible with fixed code does not establish a gain", () => {
  const root = fixture(suite(100).replace("toBe(0)", "toBe(5)"));
  const r = capture(root, "--write");
  expect(JSON.parse(r.out)).toMatchObject({
    before: "baseline-failed",
    after: "detected",
    written: false,
    ok: false,
  });
});

test("captured history is fresh by default and reusable only by explicit incremental opt-in", () => {
  const root = fixture(null);
  expect(capture(root, "--write").code).toBe(0);
  const args = ["guard", "--incremental", "hermetic-bun", "--json"];
  expect(ct(root, ...args, "--out", ".tug/baseline.json").code).toBe(0);
  expect(JSON.parse(ct(root, ...args).out).testRuns).toBe(0);
  expect(JSON.parse(ct(root, "guard", "--json").out).testRuns).toBe(3);
  write(root, { [tests]: suite(101) });
  const fast = ct(root, ...args),
    full = ct(root, ...args, "--all");
  expect(fast.code).toBe(1);
  expect(JSON.parse(fast.out).changes).toEqual(JSON.parse(full.out).changes);
});

// Reformatting now surfaces a reviewable adaptation instead of blocking replay.
test("a moved function still replays but reformatting the saved edit needs review", () => {
  const root = fixture();
  expect(capture(root, "--write").code).toBe(0);
  write(root, { [source]: `// heading\n\n${code}` });
  expect(ct(root, "guard").code).toBe(0);
  write(root, { [source]: code.replace("amount >= 100", "amount>=100") });
  expect(Bun.spawnSync(["bun", "test"], { cwd: root }).exitCode).toBe(0);
  expect(ct(root, "check").code).toBe(0);
  expect(ct(root, "guard").code).toBe(0);
  expect(JSON.parse(ct(root, "guard", "--json").out).adapted[0].mode).toBe("structural");
  write(root, { [tests]: suite(101) });
  expect(ct(root, "guard").out).toContain("survived twice");
});
test("structural replay rejects changed logic, comments and duplicate anchors", () => {
  const root = fixture();
  expect(capture(root, "--write").code).toBe(0);
  for (const body of [
    "return amount>=99 ? 0 : 5;",
    "/* amount >= 100 */ return 0;",
    "const note=`amount >= 100`;return 0;",
    'const note="amount >= 100";return 0;',
    "return amount>=100 || amount >= 100 ? 0 : 5;",
  ]) {
    write(root, { [source]: code.replace("return amount >= 100 ? 0 : 5;", body) });
    expect(ct(root, "check").code).toBe(1);
    const guard = ct(root, "guard", "--json");
    expect(guard.code).toBe(1);
    expect(JSON.parse(guard.out).changes[0].reasons[0]).toContain("cannot replay");
  }
});

function multi(both = false) {
  const other = "export function extra(x:number){return x + 2;}";
  const test2 = "tests/extra.test.ts";
  const check = (strict: boolean) =>
    `import {test,expect} from "bun:test";import {extra} from "../src/price";test("extra",()=>expect(extra(1)).${strict ? "toBe(3)" : "toBeGreaterThan(0)"});`;
  const root = project(
    {
      [source]: `${old}\n${other.replace("+ 2", "+ 1")}`,
      [tests]: suite(101),
      [test2]: check(false),
    },
    { commit: true },
  );
  write(root, { [source]: `${code}\n${other}`, [tests]: suite(100), [test2]: `${check(both)}\n` });
  commit(root);
  return root;
}
test("auto searches multiple functions and files, writes only a unique verified result", () => {
  const root = multi();
  const r = capture(root, "--auto", "--write");
  expect(r.code).toBe(0);
  const report = JSON.parse(r.out);
  expect(report).toMatchObject({
    target: `${source}#shipping`,
    tests,
    written: true,
    improved: true,
    search: { total: 4, truncated: false },
  });
  expect(report.search.attempts.length).toBe(4);
  expect(ct(root, "guard").code).toBe(0);
  expect(capture(root, "--auto", "--write").code).toBe(2);
});
test("ambiguous, exhausted and invalid searches never write", () => {
  const root = multi(true);
  for (const flags of [[], ["--limit", "1"]]) {
    const r = capture(root, "--auto", "--write", ...flags);
    expect(r.code).toBe(1);
    const x = JSON.parse(r.out);
    expect(x.status).toBe(flags.length ? "incomplete" : "ambiguous");
    expect(x.written).toBe(false);
    expect(existsSync(join(root, "tug"))).toBe(false);
  }
  expect(capture(root, "--auto", "--limit", "0").code).toBe(2);
  expect(capture(root, "--limit", "2").code).toBe(2);
  expect(capture(root, "--auto", "--tests", tests, "--target", `${source}#shipping`).code).toBe(0);
});

test("a multiline template replays just the historical hunk and preserves unrelated additions", () => {
  const css = (rule: string, extra = "") =>
    "export function shipping(){const css=`top\ncontext\n" +
    rule +
    "\nfooter\nbottom" +
    extra +
    "`;return css;}";
  const testCss = (expected: string) =>
    `import {expect,test} from "bun:test";import {shipping} from "../src/price";test("style",()=>expect(shipping()).toContain("${expected}"));`;
  const root = project({ [source]: css("old"), [tests]: testCss("context") }, { commit: true });
  write(root, { [source]: css("fixed"), [tests]: testCss("fixed") });
  commit(root);
  expect(capture(root, "--write").code).toBe(0);
  write(root, { [source]: css("fixed", "\nextra") });
  expect(ct(root, "check").code).toBe(0);
  expect(ct(root, "guard").code).toBe(0);
  expect(JSON.parse(ct(root, "guard", "--json").out).adapted[0].mode).toBe("template");
  const evidence: GuardFile = JSON.parse(readFileSync(join(root, ".tug/guard.json"), "utf8"));
  const patch = Object.values(evidence.claims)[0]?.result.joins[0]?.breaks[0]?.with;
  expect(patch).toContain("old");
  expect(patch).toContain("extra");
  write(root, { [tests]: testCss("extra") });
  expect(ct(root, "guard").out).toContain("survived twice");
  for (const changed of [
    css("changed"),
    css("fixed", "\ncontext\nfixed\nfooter\n"),
    css("fixed", `\n\${1}`),
  ]) {
    write(root, { [source]: changed });
    expect(ct(root, "check").code).toBe(1);
  }
});

test("automatic capture excludes changes to test helpers", () => {
  const helper = "tests/helpers/data.ts";
  const root = project(
    { [source]: old, [tests]: suite(101), [helper]: "export function input(){return 101;}" },
    { commit: true },
  );
  write(root, {
    [source]: code,
    [tests]: suite(100),
    [helper]: "export function input(){return 100;}",
  });
  commit(root);
  expect(JSON.parse(capture(root, "--auto").out).search.total).toBe(1);
});

test("a different owner with the same function suffix cannot inherit a capture", () => {
  const root = fixture();
  expect(capture(root, "--write").code).toBe(0);
  write(root, {
    [source]:
      "const other={shipping(amount:number){return amount >= 100 ? 0 : 5;}};export const send=other.shipping;",
  });
  expect(ct(root, "check").code).toBe(1);
  expect(JSON.parse(ct(root, "guard", "--json").out).testRuns).toBe(0);
});

test("capture help explains the search budget", () => {
  const help = ct(project({}), "capture", "--help");
  expect(help.out).toContain("--limit <n>");
  expect(help.out).toContain("default 4");
});

test("a call expression with a trailing semicolon has only one replay site", () => {
  const src = (value: number) =>
    `export function shipping(){const lines:number[]=[];lines.push(${value});return lines[0];}`;
  const suiteFor = (strict: boolean) =>
    `import {expect,test} from "bun:test";import {shipping} from "../src/price";test("line",()=>expect(shipping()).${strict ? "toBe(1)" : "toBeDefined()"});`;
  const root = project({ [source]: src(0), [tests]: suiteFor(false) }, { commit: true });
  write(root, { [source]: src(1), [tests]: suiteFor(true) });
  commit(root);
  expect(capture(root, "--write").code).toBe(0);
  write(root, { [source]: src(1).replace("push(1)", "push( 1 )") });
  expect(ct(root, "guard").code).toBe(0);
});
