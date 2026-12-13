import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ct, project } from "./helpers.ts";

setDefaultTimeout(120_000);

const FILES = {
  "src/app.ts": `export function save(store: { set(v: number): void }, log: (v: number) => void, v: number) {
  store.set(v);
  log(v);
}
export function unused(x: number) {
  return x * 2;
}
`,
  "tests/app.test.ts": `import { expect, test } from "bun:test";
import { save } from "../src/app.ts";
test("stores", () => {
  let got = 0;
  save({ set: (v) => { got = v; } }, () => {}, 3);
  expect(got).toBe(3);
});
`,
  "tug/app.yaml": `area: app
claims:
  save#stores:
    text: Stores value
    source: spec docs/app.md#save
    seams:
      - in: src/app.ts#save
        code: store.set(v);
    tests: [tests/app.test.ts > stores]
  save#logs:
    kind: boundary
    text: Logs value to external telemetry
    source: impl
    seams:
      - in: src/app.ts#save
        code: log(v);
    tests: [tests/app.test.ts > stores]
  unused#doubles:
    kind: glue
    text: Doubles input
    source: impl
    seams:
      - in: src/app.ts#unused
        code: return x * 2;
    tests: [tests/app.test.ts > stores]
`,
};

describe("tug ask & tug decide", () => {
  test("generates counterfactual questions from results.json, prioritizes boundary/survived, and records decisions", () => {
    const root = project(FILES, { commit: true });

    // First prove so .tug/results.json exists
    const prove = ct(root, "prove");
    expect(prove.code).toBe(1);

    // Ask produces counterfactual questions for survived and unreached claims (not held)
    const ask = ct(root, "ask", "--json");
    expect(ask.code).toBe(0);
    const parsed = JSON.parse(ask.out) as {
      version: number;
      questions: {
        id: string;
        claim: string;
        counterfactual: string;
        owner?: string;
      }[];
    };
    expect(parsed.questions.map((q) => q.claim)).toEqual(["app/save#logs", "app/unused#doubles"]);
    expect(parsed.questions[0]?.counterfactual).toContain("If");
    expect(parsed.questions[0]?.owner).toContain("t");

    // Chat format is readable and mentions the counterfactual
    const chat = ct(root, "ask", "--format", "chat");
    expect(chat.code).toBe(0);
    expect(chat.out).toContain("app/save#logs");
    expect(chat.out).toContain("Likely owner (git blame):");

    // Decide rejects an empty quote
    const badDecide = ct(
      root,
      "decide",
      "app/save#logs",
      "ignore",
      "--by",
      "alice",
      "--quote",
      "   ",
    );
    expect(badDecide.code).toBe(2);
    expect(badDecide.err).toContain("--quote");

    // Decide appends to tug/decisions.jsonl
    const okDecide = ct(
      root,
      "decide",
      "app/save#logs",
      "ignore",
      "--by",
      "alice",
      "--quote",
      "Telemetry logging is best-effort; acceptable if dropped.",
    );
    expect(okDecide.code).toBe(0);
    const lines = readFileSync(join(root, "tug/decisions.jsonl"), "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      claim: "app/save#logs",
      answer: "ignore",
      by: "alice",
      quote: "Telemetry logging is best-effort; acceptable if dropped.",
    });

    // After deciding, `tug ask` no longer asks about app/save#logs
    const askAfter = ct(root, "ask", "--json");
    const qsAfter = (JSON.parse(askAfter.out) as { questions: { claim: string }[] }).questions;
    expect(qsAfter.map((q) => q.claim)).toEqual(["app/unused#doubles"]);

    // `tug check` validates the append-only decisions.jsonl cleanly
    expect(ct(root, "check").code).toBe(0);
  });
});
