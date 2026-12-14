import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { findSymbol, parseSource } from "../src/ast/source.ts";
import { candidatesIn } from "../src/commands/find/candidates.ts";
import { ct, git, project, write } from "./helpers.ts";

setDefaultTimeout(120_000);

const RECORD = `export function record(
  flags: { after?: number; sheet?: boolean; out: string },
  rail: { available(): boolean; toggle(): void },
  presenter: { isOpen(): boolean },
) {
  console.log("starting record");
  const opts = run({
    after: flags.after,
    outDir: flags.out,
  });
  if (flags.after !== undefined) {
    log(flags.after);
  }
  if (!rail.available() || presenter.isOpen()) {
    return opts;
  }
  rail.toggle();
  return opts;
}

function run<T>(o: T): T {
  return o;
}

function log(_v: unknown) {}
`;

const FILES = {
  "src/record.ts": RECORD,
  "src/other.ts": "export const one = () => 1;\n",
  "tests/record.test.ts": `import { expect, test } from "bun:test";
import { record } from "../src/record.ts";

test("records into the out dir and toggles the rail", () => {
  let toggled = false;
  const rail = { available: () => true, toggle: () => { toggled = true; } };
  const r = record({ out: "x" }, rail, { isOpen: () => false });
  expect(r.outDir).toBe("x");
  expect(toggled).toBe(true);
});
`,
  "tests/other.test.ts": `import { expect, test } from "bun:test";
import { one } from "../src/other.ts";
test("one", () => expect(one()).toBe(1));
`,
};

describe("candidatesIn", () => {
  test("collects seam candidates while skipping arid console.log calls", () => {
    const s = findSymbol(parseSource("src/record.ts", RECORD), "record");
    if (!s.ok) throw new Error(s.reason);
    const cs = candidatesIn("src/record.ts", RECORD, s.symbol);
    expect(cs.some((c) => c.code.includes("console.log"))).toBe(false);
    expect(cs.map((c) => [c.line, c.code, c.breaks.length])).toEqual([
      [7, "opts = run({ after: flags.after, outDir: flags.out, })", 1],
      [8, "after: flags.after", 1],
      [9, "outDir: flags.out", 1],
      [11, "if (flags.after !== undefined) {", 2],
      [12, "log(flags.after);", 1],
      [14, "if (!rail.available() || presenter.isOpen()) {", 4],
      [15, "return opts;", 1],
      [17, "rail.toggle();", 1],
      [18, "return opts;", 1],
    ]);
  });
});

type Json = {
  version: number;
  testFiles: number;
  targets: {
    in: string;
    fixes?: number;
    candidates: {
      line: number;
      code: string;
      state: string;
      reachedBy: string[];
      breaks: { kind: string; outcome: string; doing: string }[];
    }[];
  }[];
};

describe("tug find <file#symbol>", () => {
  const root = project(FILES, { commit: true });
  const r = ct(root, "find", "src/record.ts#record", "--json");
  const out = JSON.parse(r.out) as Json;
  const at = (line: number) => out.targets[0]?.candidates.find((c) => c.line === line);

  test("maps reach by test file: only the file that runs the function reaches it", () => {
    expect(r.code).toBe(0);
    expect(out.testFiles).toBe(2);
    expect(at(17)?.reachedBy).toEqual(["tests/record.test.ts"]);
  });

  test("a candidate no test file reaches is unreached and not broken", () => {
    expect(at(12)).toMatchObject({ state: "unreached", reachedBy: [] });
    expect(at(12)?.breaks.map((b) => b.outcome)).toEqual([]);
    expect(at(15)?.state).toBe("unreached");
  });

  test("a reached candidate whose break no test notices survives", () => {
    expect(at(8)?.state).toBe("survived");
    const cond = at(14);
    expect(cond?.state).toBe("survived");
    expect(cond?.breaks.map((b) => `${b.kind}:${b.outcome}`)).toEqual([
      "drop-term:survived",
      "drop-term:survived",
      "false:survived",
      "true:detected",
    ]);
    expect(cond?.breaks[1]?.doing).toBe('dropping "|| presenter.isOpen()"');
  });

  test("a reached candidate whose breaks are all noticed is detected", () => {
    expect(at(9)?.state).toBe("detected");
    expect(at(17)?.state).toBe("detected");
    expect(at(18)?.state).toBe("undetermined"); // r.outDir throws before expect runs
  });

  test("the text lists unreached and survived candidates first", () => {
    const t = ct(root, "find", "src/record.ts#record");
    const lines = t.out.split("\n").filter((l) => /^ {2}[◌◍●?]/.test(l));
    const marks = lines.map((l) => l.trim()[0]);
    expect(marks).toEqual(["◌", "◌", "◍", "◍", "◍", "◍", "?", "●", "●"]);
    expect(t.out).toContain("src/record.ts#record");
    expect(t.out).toContain("no test reaches this");
    expect(t.out).toContain("reached by tests/record.test.ts");
    expect(t.out).toContain('dropping "|| presenter.isOpen()" passes');
  });

  test("a symbol that is not there is a usage error", () => {
    const bad = ct(root, "find", "src/record.ts#nope");
    expect(bad.code).toBe(2);
    expect(bad.err).toContain("nope");
  });
});

describe("tug find --diff", () => {
  test("targets only seams on lines modified since the given ref", () => {
    const root = project(FILES, { commit: true });
    write(root, {
      "src/record.ts": RECORD.replace("rail.toggle();", "rail.toggle(); // touched"),
    });
    const r = ct(root, "find", "--diff", "HEAD", "--json");
    expect(r.code).toBe(0);
    const out = JSON.parse(r.out) as Json;
    expect(out.targets.map((t) => t.in)).toEqual(["src/record.ts#record"]);
    expect(out.targets[0]?.candidates.map((c) => c.code)).toEqual(["rail.toggle();"]);
  });
});

describe("tug find scoping & runner filtering", () => {
  test("skips vitest/playwright-only test files when running under bun test", () => {
    const root = project(
      {
        ...FILES,
        "apps/web/browser.test.ts": `import { describe, expect, it } from "vitest";
describe("web", () => {
  it("runs in vitest", () => expect(1).toBe(1));
});
`,
      },
      { commit: true },
    );
    const r = ct(root, "find", "src/record.ts#record", "--jobs", "2", "--json");
    expect(r.code).toBe(0);
    const out = JSON.parse(r.out) as Json & { failingFiles: { file: string }[] };
    expect(out.testFiles).toBe(2);
    expect(out.failingFiles).toEqual([]);
    expect(r.err).toContain("vitest");
  });

  test("--tests narrows the test files scanned for reach", () => {
    const root = project(FILES, { commit: true });
    const r = ct(root, "find", "src/record.ts#record", "--tests", "tests/record.test.ts", "--json");
    expect(r.code).toBe(0);
    const out = JSON.parse(r.out) as Json;
    expect(out.testFiles).toBe(1);
    expect(out.targets[0]?.candidates.find((c) => c.line === 17)?.state).toBe("detected");
  });

  test("--propose emits a valid thin tug/*.yaml ledger covering unreached and survived seams", () => {
    const root = project(FILES, { commit: true });
    const r = ct(
      root,
      "find",
      "src/record.ts#record",
      "--tests",
      "tests/record.test.ts",
      "--propose",
      "--area",
      "recording",
    );
    expect(r.code).toBe(0);
    expect(r.out).toContain("area: recording");
    expect(r.out).toContain("source: impl");
    expect(r.out).toContain("in: src/record.ts#record");
    // Write proposed ledger into the project and verify `tug check` accepts it with 0 errors
    write(root, { "tug/recording.yaml": r.out });
    const chk = ct(root, "check");
    expect(chk.code).toBe(0);
  });
});

describe("tug find --hotspots", () => {
  test("ranks functions by the fix commits that touched them, and finds in the top ones", () => {
    const root = project(FILES, { commit: true });
    const commit = (msg: string) => {
      git(root, "add", "-A");
      git(
        root,
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@e",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-qm",
        msg,
      );
    };
    write(root, { "src/record.ts": RECORD.replace("rail.toggle();", "rail.toggle(); // 1") });
    commit("fix: toggle the rail");
    write(root, { "src/record.ts": RECORD.replace("rail.toggle();", "rail.toggle(); // 2") });
    commit("fix(record): toggle it again");
    write(root, { "src/other.ts": "export const one = () => 1; // a\n" });
    commit("fix: one");
    write(root, { "src/record.ts": RECORD.replace("return o;", "return o; // x") });
    commit("feat: run differently");

    const r = ct(root, "find", "--hotspots", "--top", "1", "--json");
    expect(r.code).toBe(0);
    const out = JSON.parse(r.out) as Json;
    expect(out.targets.map((t) => [t.in, t.fixes])).toEqual([["src/record.ts#record", 2]]);

    const list = ct(root, "find", "--hotspots", "--list");
    expect(list.out).toContain("src/record.ts#record");
    expect(list.out).toContain("2 fix commit(s)");
    expect(list.out).toContain("src/other.ts#one");
    expect(list.out).not.toContain("#run");
  }, 60_000);
});

test("find distinguishes unchecked transformations, assertions and incidental crashes", () => {
  const root = project(
    {
      "src/lines.ts":
        'export function lines(raw:string){ return Bun.stripANSI(raw).split("\\n"); }',
      "tests/lines.test.ts":
        'import {expect,test} from "bun:test"; import {lines} from "../src/lines"; test("plain",()=>expect(lines("hi").length).toBe(1));',
    },
    { commit: true },
  );
  const scan = () => ct(root, "find", "src/lines.ts#lines", "-q");
  const first = scan();
  expect(first.out).toContain("bypassing Bun.stripANSI passes");
  expect(first.out).toContain("exception without an assertion failure");
  expect(first.out).toContain("src/lines.ts:1");
  write(root, {
    "tests/lines.test.ts":
      'import {expect,test} from "bun:test"; import {lines} from "../src/lines"; test("color",()=>expect(lines("\\x1b[31mhi\\x1b[0m")).toEqual(["hi"]));',
  });
  const second = scan();
  expect(second.out).toContain("2 detected, 0 undetermined");
  expect(second.out).toContain("color");
});

test("find keeps JSON for empty hotspot scans and inline ledger previews", () => {
  const root = project(FILES, { commit: true });
  const empty = ct(root, "find", "--hotspots", "--quiet", "--json");
  expect(empty.code).toBe(0);
  expect(JSON.parse(empty.out)).toMatchObject({ version: 1, targets: [], testRuns: 0 });
  const preview = ct(root, "find", "src/record.ts#record", "--propose", "--json", "-q");
  expect(preview.code).toBe(0);
  expect(JSON.parse(preview.out).yaml).toContain("claims:");
  expect(ct(root, "find", "--diff", "HEAD", "--runner", "unknown", "--json").code).toBe(2);
});
