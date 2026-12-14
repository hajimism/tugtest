import { describe, expect, test } from "bun:test";
import { audit } from "../src/commands/audit/index.ts";
import { ct, project, write } from "./helpers.ts";

describe("tug audit (static test-integrity)", () => {
  test("passes cleanly on strong, well-structured tests", () => {
    const root = project({
      "src/math.ts": "export const add = (a: number, b: number) => a + b;\n",
      "tests/math.test.ts": `import { expect, test } from "bun:test";
import { add } from "../src/math.ts";

test("adds two numbers", () => {
  expect(add(2, 3)).toBe(5);
});
`,
    });
    const r = ct(root, "audit", "--json");
    expect(r.code).toBe(0);
    const j = JSON.parse(r.out);
    expect(j.ok).toBe(true);
    expect(j.findings).toEqual([]);
  });

  test("flags zero-assertion, weak-only, tautology, empty-catch, skip, and self-mock", async () => {
    const root = project({
      "src/app.ts": "export const save = () => 1;\n",
      "tests/theater.test.ts": `import { expect, mock, test } from "bun:test";
import { save } from "../src/app.ts";

mock.module("../src/app.ts", () => ({ save: () => 1 }));

test("no assertion at all", () => {
  save();
});

test("only weak assertion", () => {
  const res = save();
  expect(res).toBeDefined();
});

test("tautology", () => {
  expect(true).toBe(true);
});

test("swallows error", () => {
  try {
    save();
  } catch (e) {}
  expect(save()).toBe(1);
});

test.skip("skipped test", () => {
  expect(save()).toBe(1);
});
`,
    });

    const report = await audit(root);
    const codes = report.findings.map((f) => f.code);
    expect(codes).toContain("A101"); // zero-assertion
    expect(codes).toContain("A102"); // weak-assertion-only
    expect(codes).toContain("A103"); // tautology
    expect(codes).toContain("A104"); // empty-catch
    expect(codes).toContain("A105"); // skipped-test
    expect(codes).toContain("A106"); // self-mock

    // A103/A106 are errors so exit code is 1 even without --strict
    expect(ct(root, "audit").code).toBe(1);
  });

  test("warning-only findings exit 0 by default and exit 1 under --strict", () => {
    const root = project({
      "src/app.ts": "export const save = () => 1;\n",
      "tests/weak.test.ts": `import { expect, test } from "bun:test";
import { save } from "../src/app.ts";

test("weak only", () => {
  expect(save()).toBeDefined();
});
`,
    });
    expect(ct(root, "audit").code).toBe(0);
    expect(ct(root, "audit", "--strict").code).toBe(1);
  });

  test("does not flag tautology when expect(fn()).toBe(true) tests a dynamic expression", async () => {
    const root = project({
      "src/flag.ts": "export const isReady = () => true;\n",
      "tests/flag.test.ts": `import { expect, test } from "bun:test";
import { isReady } from "../src/flag.ts";

test("ready returns true", () => {
  expect(isReady()).toBe(true);
});
`,
    });
    const report = await audit(root);
    expect(report.findings).toEqual([]);
  });

  test("supports expect.element/soft/poll, exact toBeNull/toBeUndefined, and curried test.skipIf names", async () => {
    const root = project({
      "src/ui.ts": "export const value = () => undefined;\n",
      "tests/ui.test.ts": `import { expect, test } from "bun:test";
import { value } from "../src/ui.ts";

test("exact undefined and null checks are strong assertions", () => {
  expect(value()).toBeUndefined();
});

test("vitest browser expect.element is recognized", async () => {
  await expect.element({ text: "hi" }).toHaveTextContent("hi");
});

test.skipIf(false)("runs conditionally", () => {
  expect(1 + 1).toBe(2);
});
`,
    });
    const report = await audit(root);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      code: "A105",
      test: "runs conditionally",
    });
  });

  test("--diff flags test deletion, skipping, assertion weakening, and ledger weakening as errors", () => {
    const root = project(
      {
        "src/app.ts": "export const save = () => ({ id: 1 });\n",
        "tests/app.test.ts": `import { expect, test } from "bun:test";
import { save } from "../src/app.ts";

test("saves id", () => {
  expect(save()).toEqual({ id: 1 });
});

test("will be removed", () => {
  expect(save().id).toBe(1);
});
`,
        "tug/app.yaml": `area: app
claims:
  save#id:
    text: Returns id
    source: impl
    seams:
      - in: src/app.ts#save
        code: "({ id: 1 })"
`,
      },
      { commit: true },
    );

    // Tamper with tests and ledger
    write(root, {
      "tests/app.test.ts": `import { expect, test } from "bun:test";
import { save } from "../src/app.ts";

test.skip("saves id", () => {
  expect(save()).toBeDefined();
});
`,
      "tug/app.yaml": `area: app
claims:
  save#id:
    text: Returns id
    source: impl
    seams:
      - in: src/app.ts#save
        code: "({ id: 1 })"
        generate: false
`,
    });

    const r = ct(root, "audit", "--diff", "HEAD", "--json");
    expect(r.code).toBe(1);
    const j = JSON.parse(r.out) as {
      ok: boolean;
      findings: { code: string; rule: string; level: string }[];
    };
    expect(j.ok).toBe(false);
    const codes = j.findings.map((f) => f.code);
    expect(codes).toContain("A201"); // test-deleted
    expect(codes).toContain("A202"); // test-skipped
    expect(codes).toContain("A203"); // assertion-weakened
    expect(codes).toContain("A204"); // ledger-weakened
  });
});

test("A201 accepts an unambiguous title-only rename in the same suite", async () => {
  const original =
    'describe("orders",()=>{test("free shipping",()=>expect(shipping(100)).toBe(0));});';
  const renamed = original.replace("free shipping", "free delivery");
  const root = project({ "order.test.ts": original }, { commit: true });
  write(root, { "order.test.ts": renamed });
  expect((await audit(root, { diff: "HEAD" })).findings).toEqual([]);
  for (const edited of [
    renamed.replace("100", "101"),
    renamed.replace("test(", "test.skip("),
    renamed.replace("orders", "baskets"),
    renamed + renamed.replace("delivery", "postage"),
  ]) {
    write(root, { "order.test.ts": edited });
    const result = await audit(root, { diff: "HEAD" });
    expect(result.findings.some((f) => f.code === "A201")).toBe(true);
  }
});
test("A201 cannot count an unchanged sibling as a rename", async () => {
  const one = 'test("one",()=>expect(f()).toBe(0));';
  const two = one.replace("one", "two");
  const root = project({ "order.test.ts": one + two }, { commit: true });
  write(root, { "order.test.ts": two });
  expect((await audit(root, { diff: "HEAD" })).findings.map((f) => f.code)).toContain("A201");
});
