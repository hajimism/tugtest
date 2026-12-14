// Public CLI --json contract tests across all commands (audit, check, find, prove, guard, ask).
// Protects machine-readable CLI shapes consumed by AI agents, scripts, and CI workflows.
import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ct, project } from "./helpers.ts";

setDefaultTimeout(30_000);

type JsonObject = Record<string, unknown>;

function parseJson(out: string): JsonObject {
  const parsed: unknown = JSON.parse(out);
  expect(typeof parsed).toBe("object");
  expect(parsed).not.toBeNull();
  expect(Array.isArray(parsed)).toBe(false);
  return parsed as JsonObject;
}

describe("CLI --json output contracts (version 1)", () => {
  let root = "";

  beforeAll(() => {
    root = project(
      {
        "src/math.ts": `
export function clamp(n: number, min: number, max: number): number {
  if (n < min) return min;
  if (n > max) return max;
  return n;
}
`,
        "tests/math.test.ts": `
import { expect, test } from "bun:test";
import { clamp } from "../src/math.ts";

test("clamps values inside bounds", () => {
  expect(clamp(-5, 0, 10)).toBe(0);
  expect(clamp(15, 0, 10)).toBe(10);
  expect(clamp(5, 0, 10)).toBe(5);
});
`,
        "tug/math.yaml": `
area: math
claims:
  clamp#lower-bound:
    text: Values below min are clamped to min
    source: impl
    seams:
      - in: src/math.ts#clamp
        code: if (n < min) return min;
    tests:
      - tests/math.test.ts > clamps values inside bounds
`,
      },
      { commit: true },
    );
  });

  test("tug audit --json satisfies AuditResult v1 contract", () => {
    const r = ct(root, "audit", "--json");
    expect(r.code).toBe(0);
    const body = parseJson(r.out);
    expect(body.version).toBe(1);
    expect(body.ok).toBe(true);
    expect(body.filesScanned).toBe(1);
    expect(body.testsScanned).toBe(1);
    expect(body.findings).toEqual([]);
    expect(typeof body.ms).toBe("number");
  });

  test("tug check --json satisfies CheckReport v1 contract", () => {
    const r = ct(root, "check", "--json");
    expect(r.code).toBe(0);
    const body = parseJson(r.out);
    expect(body.version).toBe(1);
    expect(body.ok).toBe(true);
    expect(body.claims).toBe(1);
    expect(body.problems).toEqual([]);
  });

  test("tug find --json satisfies FindResult v1 contract", () => {
    const r = ct(root, "find", "src/math.ts#clamp", "--json");
    expect(r.code).toBe(0);
    const body = parseJson(r.out);
    expect(body.version).toBe(1);
    expect(typeof body.dirty).toBe("boolean");
    expect(typeof body.ms).toBe("number");
    expect(body.testFiles).toBe(1);
    expect(typeof body.testRuns).toBe("number");
    expect(body.failingFiles).toEqual([]);

    const targets = body.targets as JsonObject[];
    expect(targets.length).toBe(1);
    const target = targets[0] as JsonObject;
    expect(target.in).toBe("src/math.ts#clamp");

    const candidates = target.candidates as JsonObject[];
    expect(candidates.length).toBeGreaterThan(0);
    const first = candidates[0] as JsonObject;
    expect(typeof first.line).toBe("number");
    expect(typeof first.code).toBe("string");
    expect(typeof first.boundary).toBe("boolean");
    expect(["detected", "survived", "unreached", "undetermined"]).toContain(String(first.state));
    expect(Array.isArray(first.reachedBy)).toBe(true);
    expect(Array.isArray(first.breaks)).toBe(true);
  });

  test("tug prove --json satisfies Proof v1 contract", () => {
    const r = ct(root, "prove", "--json");
    expect(r.code).toBe(0);
    const body = parseJson(r.out);
    expect(body.version).toBe(1);
    expect(typeof body.dirty).toBe("boolean");
    expect(typeof body.ms).toBe("number");
    expect(typeof body.testRuns).toBe("number");

    const claims = body.claims as JsonObject[];
    expect(claims.length).toBe(1);
    const claim = claims[0] as JsonObject;
    expect(claim.id).toBe("math/clamp#lower-bound");
    expect(claim.state).toBe("held");

    const joins = claim.joins as JsonObject[];
    expect(joins.length).toBe(1);
    const join = joins[0] as JsonObject;
    expect(join.in).toBe("src/math.ts#clamp");
    expect(join.code).toBe("if (n < min) return min;");
    expect(join.reached).toBe(true);
    expect(join.state).toBe("held");
    expect(typeof join.symbolHash).toBe("string");

    const breaks = join.breaks as JsonObject[];
    expect(breaks.length).toBeGreaterThan(0);
    const br = breaks[0] as JsonObject;
    expect(typeof br.kind).toBe("string");
    expect(br.from).toBe("generated");
    expect(typeof br.replaces).toBe("string");
    expect(typeof br.with).toBe("string");
    expect(typeof br.doing).toBe("string");
    expect(br.outcome).toBe("detected");
    expect(typeof br.ms).toBe("number");
    expect(br.runs).toBe(2);
  });

  test("tug guard --json satisfies GuardReport v1 contract without leaking raw result to stdout", () => {
    const r = ct(root, "guard", "--json");
    expect(r.code).toBe(0);
    const body = parseJson(r.out);
    expect(body.version).toBe(1);
    expect(body.ok).toBe(true);
    expect(body.baseline).toBeNull();
    expect(body.ledgerChanged).toEqual([]);
    expect(Array.isArray(body.changes)).toBe(true);
    expect(body.disclosed).toEqual([]);
    expect(typeof body.testRuns).toBe("number");
    expect(typeof body.ms).toBe("number");
    // Security contract (ADR 0014): stdout JSON never includes the raw GuardFile `result` (hidden breaks).
    expect("result" in body).toBe(false);

    // Persisted `.tug/guard.json` satisfies GuardFile v1 contract.
    const guardFile = parseJson(readFileSync(join(root, ".tug/guard.json"), "utf8"));
    expect(guardFile.version).toBe(1);
    expect(typeof guardFile.at).toBe("string");
    expect(guardFile.seeded).toBe(false);
    const savedClaims = guardFile.claims as Record<string, JsonObject>;
    const saved = savedClaims["math/clamp#lower-bound"] as JsonObject;
    expect(saved.state).toBe("held");
    expect(saved.carried).toBe(false);
    expect(typeof saved.entry).toBe("string");
    expect(Array.isArray(saved.joins)).toBe(true);
  });

  test("tug ask --format json satisfies AskReport v1 contract", () => {
    const r = ct(root, "ask", "--format", "json");
    expect(r.code).toBe(0);
    const body = parseJson(r.out);
    expect(body.version).toBe(1);

    const questions = body.questions as JsonObject[];
    expect(questions.length).toBe(1);
    const q = questions[0] as JsonObject;
    expect(typeof q.id).toBe("string");
    expect(q.claim).toBe("math/clamp#lower-bound");
    expect(q.kind).toBe("glue");
    expect(q.text).toBe("Values below min are clamped to min");
    expect(typeof q.textHash).toBe("string");
    expect(typeof q.questionHash).toBe("string");
    expect(typeof q.counterfactual).toBe("string");
    const options = q.options as JsonObject[];
    expect(options.map((o) => o.answer)).toEqual(["spec", "bug", "ignore", "unsure"]);
    const seam = q.seam as JsonObject;
    expect(seam.in).toBe("src/math.ts#clamp");
    expect(seam.file).toBe("src/math.ts");
  });

  test("tug decide --json satisfies DecisionWrite v1 contract", () => {
    const r = ct(
      root,
      "decide",
      "math/clamp#lower-bound",
      "spec",
      "--quote",
      "Clamping below min is required by contract",
      "--json",
    );
    expect(r.code).toBe(0);
    const body = parseJson(r.out);
    expect(body.version).toBe(1);
    expect(body.file).toBe("tug/decisions.jsonl");
    const rec = body.record as JsonObject;
    expect(rec.claim).toBe("math/clamp#lower-bound");
    expect(rec.answer).toBe("spec");
    expect(rec.via).toBe("agent");
  });

  test("--quiet suppresses progress logs on stderr while preserving --json stdout", () => {
    const r = ct(root, "prove", "--json", "--quiet");
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    const body = parseJson(r.out);
    expect(body.version).toBe(1);
  });
});
