import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ct, git, project, write } from "./helpers.ts";

setDefaultTimeout(30000);
const fixed = 'export function shipping(n:number){return {fee:n>=100?0:5,currency:"USD"}}';
const suite = (n: number, currency = true) => `import {test,expect} from "bun:test";
import {shipping} from "./order";
test("free shipping",()=>expect(shipping(${n}).fee).toBe(0));
${currency ? 'test("currency",()=>expect(shipping(101).currency).toBe("USD"));' : ""}`;
function fixture(n = 100, source = fixed) {
  const root = project(
    {
      "order.ts": fixed.replace(">=", ">").replace("USD", "usd"),
      "order.test.ts": suite(101, false),
    },
    { commit: true },
  );
  write(root, { "order.ts": source, "order.test.ts": suite(n) });
  git(root, "add", "-A");
  git(
    root,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.org",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "fix: shipping threshold and currency",
  );
  return root;
}
test("combined capture suggests splitting and guard flags a lost witness even when still held", () => {
  const root = fixture();
  const capture = ct(root, "capture", "--auto", "--write", "--json");
  expect(capture.code).toBe(0);
  expect(ct(root, "guard", "--out", ".tug/baseline.json").code).toBe(0);
  write(root, { "order.test.ts": suite(101) });
  const result = ct(root, "guard", "--all", "--json", "--comment", "review.md");
  expect(result.code).toBe(0);
  const { claim, splitCount } = JSON.parse(capture.out);
  expect(JSON.parse(result.out).witnessLosses).toEqual([
    { id: claim, lost: ["free shipping"], current: ["currency"] },
  ]);
  expect(readFileSync(join(root, "review.md"), "utf8")).toContain("free shipping");
  expect(splitCount).toBe(2);
  write(root, { "order.test.ts": suite(100) });
  expect(JSON.parse(ct(root, "guard", "--json").out).witnessLosses).toEqual([]);
});
test("split capture guards each edit even if the other assertion still fires", () => {
  const root = fixture();
  const split = ct(root, "capture", "--split", "--json", "--write");
  expect(split.code).toBe(0);
  const r = JSON.parse(split.out);
  expect(r).toMatchObject({
    version: 1,
    status: "verified",
    written: true,
    improved: true,
    testRuns: 16,
    edits: [
      { code: "n>=100", replacement: "n>100", witnesses: ["free shipping"], improved: true },
      { code: '"USD"', replacement: '"usd"', witnesses: ["currency"], improved: true },
    ],
  });
  expect(readFileSync(join(root, r.ledger), "utf8")).toBe(r.yaml);
  expect(ct(root, "capture", "--split", "--write").code).toBe(2);
  expect(ct(root, "check").code).toBe(0);
  expect(ct(root, "prove").code).toBe(0);
  expect(ct(root, "guard", "--out", ".tug/baseline.json").code).toBe(0);
  write(root, { "order.test.ts": suite(101) });
  const g = ct(root, "guard", "--all", "--json");
  expect(g.code).toBe(1);
  const changes = JSON.parse(g.out).changes;
  expect(
    changes
      .filter((c: { change: string }) => c.change === "regressed")
      .map((c: { id: string }) => c.id),
  ).toEqual([r.edits[0].claim]);
  expect(
    changes.find((c: { id: string }) => c.id === r.edits[0].claim).reasons.join(" "),
  ).toContain("n>=100");
  expect(changes.find((c: { id: string }) => c.id === r.edits[0].claim).replay).toMatchObject({
    target: "order.ts#shipping",
    tests: ["order.test.ts"],
    outcome: "survived",
    previousWitnesses: ["free shipping"],
  });
  write(root, { "order.test.ts": suite(100) });
  expect(ct(root, "guard", "--all").code).toBe(0);
  expect(git(root, "diff", "--", "order.ts")).toBe("");
});
test("one missed edit blocks the entire write and leaves actionable evidence", () => {
  const root = fixture(101);
  const result = ct(root, "capture", "--split", "--write", "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.out)).toMatchObject({
    status: "unconfirmed",
    written: false,
    improved: false,
    edits: [{ after: "survived" }, { after: "detected" }],
  });
  expect(existsSync(join(root, "tug"))).toBe(false);
});
test("split cannot silently omit edits, run past budget, or fall back to a combined test", () => {
  const root = fixture();
  const short = ct(root, "capture", "--split", "--limit", "1", "--write", "--json");
  expect(short.code).toBe(1);
  expect(JSON.parse(short.out)).toMatchObject({
    status: "incomplete",
    splitCount: 2,
    testRuns: 0,
    written: false,
  });
  expect(ct(root, "capture", "--split", "--auto").code).toBe(2);
  expect(existsSync(join(root, "tug"))).toBe(false);
  const other = fixture(100, fixed.replace("return", "void n; return"));
  expect(ct(other, "capture", "--split", "--write").code).toBe(2);
  expect(existsSync(join(other, "tug"))).toBe(false);
});
