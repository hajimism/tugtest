import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { ct, git, project, write } from "./helpers.ts";

setDefaultTimeout(60_000);

const SRC = {
  "src/form.ts": `// Signup form
export function onChange(field: string, v: string) {
  setValue(field, v);
  validateField(field);
}
export function onBlur(field: string) {
  validateField(field);
}
function setValue(_f: string, _v: string) {}
function validateField(_f: string) {}
`,
  "tests/form.test.ts": "",
};

const GOOD = `area: signup
claims:
  validation#clear-on-fix:
    text: Fixing a field clears its error
    source: defect "#412"
    seams:
      - in: src/form.ts#onChange
        code: validateField(field)
    tests:
      - tests/form.test.ts > fixing email clears only the email error
  rules#required:
    kind: unit
    text: An empty required field is invalid
    source: spec docs/signup.md#validation
    tests: [tests/form.test.ts]
`;

const ledger = (yaml: string, dir = "tug") => ({ ...SRC, [`${dir}/signup.yaml`]: yaml });

describe("tug check", () => {
  test("a ledger with no problem exits 0 and says how many claims it read", () => {
    const r = ct(project(ledger(GOOD)), "check");
    expect(r.err).toBe("");
    expect(r.out).toContain("2 claim(s)");
    expect(r.code).toBe(0);
  });

  test("backward compatibility: still reads legacy confidence/*.yaml with joins:", () => {
    const legacy = GOOD.replace("seams:", "joins:");
    const r = ct(project(ledger(legacy, "confidence")), "check");
    expect(r.code).toBe(0);
    expect(r.out).toContain("2 claim(s)");
  });

  test("1: a claim without a source fails, with how to fix it", () => {
    const r = ct(project(ledger(GOOD.replace('    source: defect "#412"\n', ""))), "check");
    expect(r.code).toBe(1);
    expect(r.out).toContain("✗ E101 signup/validation#clear-on-fix: missing source");
    expect(r.out).toContain("fix:");
  });

  test("1: a source of a kind the ledger does not know fails", () => {
    const r = ct(project(ledger(GOOD.replace('defect "#412"', "hunch"))), "check");
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      '✗ E101 signup/validation#clear-on-fix: unsupported source kind "hunch"',
    );
  });

  test("2: a glue or boundary claim without a seam fails; a unit claim does not", () => {
    const noSeam = GOOD.replace(/ {4}seams:\n(?: {6}.*\n)+/, "");
    const r = ct(project(ledger(noSeam)), "check");
    expect(r.code).toBe(1);
    expect(r.out).toContain("✗ E102 signup/validation#clear-on-fix: missing seam");
    expect(r.out).not.toContain("E102 signup/rules#required");
  });

  test("3: code the symbol no longer holds fails with actionable fix", () => {
    const r = ct(project(ledger(GOOD.replace("validateField(field)", "validate(field)"))), "check");
    expect(r.code).toBe(1);
    expect(r.out).toContain("✗ E103 signup/validation#clear-on-fix: seam code not found");
    expect(r.out).toContain("in:   src/form.ts#onChange");
    expect(r.out).toContain("code: validate(field)");
  });

  test("3: code in the file twice but in the symbol once is found", () => {
    expect(ct(project(ledger(GOOD)), "check").code).toBe(0);
  });

  test("3: code twice in the symbol fails and says to lengthen it", () => {
    const twice = {
      ...SRC,
      "src/form.ts": SRC["src/form.ts"].replace(
        "  setValue(field, v);\n",
        "  validateField(field);\n",
      ),
    };
    const r = ct(project({ ...twice, "tug/signup.yaml": GOOD }), "check");
    expect(r.code).toBe(1);
    expect(r.out).toContain("✗ E103 signup/validation#clear-on-fix: seam code is not unique");
    expect(r.out).toContain("2 matches");
  });

  test("3: a missing file, a missing symbol, and an ambiguous symbol each fail", () => {
    const missingFile = ct(project(ledger(GOOD.replace("src/form.ts#", "src/gone.ts#"))), "check");
    expect(missingFile.out).toContain("✗ E103 signup/validation#clear-on-fix: file not found");
    const missingSymbol = ct(project(ledger(GOOD.replace("#onChange", "#onInput"))), "check");
    expect(missingSymbol.out).toContain("✗ E103 signup/validation#clear-on-fix: symbol not found");
    expect(missingSymbol.out).toContain("onChange");
    const dup = {
      ...SRC,
      "src/form.ts": `${SRC["src/form.ts"]}export const handlers = { onChange: () => validateField("x") };\n`,
    };
    const ambiguous = ct(project({ ...dup, "tug/signup.yaml": GOOD }), "check");
    expect(ambiguous.out).toContain("✗ E103 signup/validation#clear-on-fix: ambiguous symbol");
    expect(ambiguous.out).toContain("handlers.onChange");
  });

  test("3: order seams are checked against actual call order in the symbol", () => {
    const okOrder = GOOD.replace("code: validateField(field)", "order: [setValue, validateField]");
    expect(ct(project(ledger(okOrder)), "check").code).toBe(0);

    const wrongOrder = GOOD.replace(
      "code: validateField(field)",
      "order: [validateField, setValue]",
    );
    const bad = ct(project(ledger(wrongOrder)), "check");
    expect(bad.code).toBe(1);
    expect(bad.out).toContain(
      '✗ E103 signup/validation#clear-on-fix: call "setValue" not found in declared order',
    );
  });

  test("4: a boundary claim using fakes must have a matching contract claim covering each fake", () => {
    const withFake = `${GOOD}  api#signup:
    kind: boundary
    text: Signup saves user
    source: impl
    seams:
      - in: src/form.ts#onChange
        code: setValue(field, v);
    fakes: [tests/fake-server.ts]
`;
    const missing = ct(project(ledger(withFake)), "check");
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("✗ E104 signup/api#signup: fake(s) not bound by a contract");

    const withContract = `${withFake}  api#fake-contract:
    kind: contract
    text: Fake matches real
    source: impl
    contract: src/contract.ts
    against: [src/form.ts, tests/fake-server.ts]
`;
    expect(ct(project(ledger(withContract)), "check").code).toBe(0);
  });

  test("thin ledger: omitting tests: is valid without warnings", () => {
    const thin = GOOD.replace(/ {4}tests:\n {6}- .*\n/, "");
    const r = ct(project(ledger(thin), { commit: true }), "check");
    expect(r.code).toBe(0);
    expect(r.out).toContain("2 claim(s), no problems");
  });

  test("6: a claim gone since HEAD without a retired entry fails", () => {
    const root = project(ledger(GOOD), { commit: true });
    write(root, {
      "tug/signup.yaml": GOOD.replace(/ {2}rules#required:\n(?: {4}.*\n)+/, ""),
    });
    const r = ct(root, "check");
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      "✗ E106 signup/rules#required: claim removed without a `retired` entry",
    );
    expect(r.out).toContain("HEAD");
  });

  test("6: a claim gone with a reason in retired passes", () => {
    const root = project(ledger(GOOD), { commit: true });
    const without = GOOD.replace(/ {2}rules#required:\n(?: {4}.*\n)+/, "");
    write(root, {
      "tug/signup.yaml": `${without}retired:\n  rules#required:\n    reason: Validation moved to the server\n`,
    });
    expect(ct(root, "check").code).toBe(0);
  });

  test("6: a retired entry needs a reason, and replaced-by must name a claim", () => {
    const r = ct(
      project(ledger(`${GOOD}retired:\n  rules#old:\n    replaced-by: rules#nope\n`)),
      "check",
    );
    expect(r.code).toBe(1);
    expect(r.out).toContain("✗ E106 signup/rules#old: retired entry is missing a reason");
    expect(r.out).toContain(
      '✗ E106 signup/rules#old: replaced-by target "signup/rules#nope" does not exist',
    );
  });

  test("6: --base compares with another commit", () => {
    const root = project(ledger(GOOD), { commit: true });
    const base = git(root, "rev-parse", "HEAD").trim();
    write(root, {
      "tug/signup.yaml": GOOD.replace(/ {2}rules#required:\n(?: {4}.*\n)+/, ""),
    });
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
      "drop",
    );
    expect(ct(root, "check").code).toBe(0);
    const r = ct(root, "check", "--base", base);
    expect(r.code).toBe(1);
    expect(r.out).toContain("E106 signup/rules#required");
  });

  test("6: outside a git repository, removal is not checked and says so", () => {
    const r = ct(project(ledger(GOOD)), "check");
    expect(r.code).toBe(0);
    expect(r.out).toContain("! W206");
  });

  test("7: modifying or deleting lines from decisions.jsonl fails E107", () => {
    const line1 = JSON.stringify({
      claim: "signup/validation#clear-on-fix",
      answer: "spec",
      by: "alice",
      via: "human",
      quote: "Confirmed by PM in #412",
      at: "2026-12-01T00:00:00.000Z",
    });
    const root = project(
      { ...ledger(GOOD), "tug/decisions.jsonl": `${line1}\n` },
      { commit: true },
    );
    // Appending a valid line passes
    const line2 = JSON.stringify({
      claim: "signup/rules#required",
      answer: "spec",
      by: "bob",
      via: "human",
      quote: "Still required",
      at: "2026-12-02T00:00:00.000Z",
    });
    write(root, { "tug/decisions.jsonl": `${line1}\n${line2}\n` });
    expect(ct(root, "check").code).toBe(0);

    // Rewriting line 1 fails E107
    write(root, { "tug/decisions.jsonl": `${line1.replace("alice", "mallory")}\n${line2}\n` });
    const bad = ct(root, "check");
    expect(bad.code).toBe(1);
    expect(bad.out).toContain("✗ E107");
  });

  test("--json gives the problems as data", () => {
    const r = ct(
      project(ledger(GOOD.replace("validateField(field)", "validate(field)"))),
      "check",
      "--json",
    );
    expect(r.code).toBe(1);
    const j = JSON.parse(r.out);
    expect(j).toMatchObject({ version: 1, ok: false, claims: 2 });
    expect(j.problems).toContainEqual({
      code: "E103",
      level: "error",
      ledger: "tug/signup.yaml",
      claim: "signup/validation#clear-on-fix",
      message: "seam code not found",
      fields: { in: "src/form.ts#onChange", code: "validate(field)" },
      fix: "Update `code:` to match the seam inside onChange, or revise the claim if behavior changed.",
    });
  });

  test("with no ledger, says where it looked and exits 1", () => {
    const r = ct(project({ "src/x.ts": "" }), "check");
    expect(r.code).toBe(1);
    expect(r.out).toContain("tug/");
  });
});
