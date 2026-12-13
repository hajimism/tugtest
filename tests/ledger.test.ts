import { describe, expect, test } from "bun:test";
import { parseLedger } from "../src/ledger/schema.ts";

const SAMPLE = `# tug/signup.yaml
area: signup

claims:
  validation#clear-on-fix:
    text: Fixing a field clears its error
    source: defect "#412"
    seams:
      - in: src/features/signup/useSignupForm.ts#onChange
        code: validateField(field)
    assumes: [rules#required, rules#format]
    tests:
      - src/features/signup/useSignupForm.test.ts > fixing email clears only the email error

  validation#revalidate-on-change:
    text: Changing an input revalidates that field
    source: impl
    seams:
      - in: src/features/signup/useSignupForm.ts#onChange
        order: [setValue, validateField]

  api#returns-user:
    kind: boundary
    scope: e2e
    text: Signup displays the returned user
    source: type packages/contracts/signup.ts
    seams:
      - in: apps/web/src/features/signup/api.ts#signup
        code: return parseUser(await res.json())
      - in: apps/api/src/routes/signup.ts#post
        code: return c.json(toUser(row))
    fakes: [apps/web/test/fakes/signup-server.ts]
    tests:
      - apps/e2e/signup.spec.ts > displays user name after signup

  api#fake-keeps-contract:
    kind: contract
    text: Fake server matches real server contract
    source: type packages/contracts/signup.ts
    contract: packages/contracts/signup.contract.ts
    against:
      - apps/api/src/routes/signup.ts
      - apps/web/test/fakes/signup-server.ts

  rules#required:
    kind: unit
    text: Empty required field is invalid
    source: spec docs/signup.md#validation
    tests: [src/features/signup/rules.test.ts]

retired:
  validation#validate-on-blur:
    reason: Validation now runs on every input change
    replaced-by: validation#revalidate-on-change
`;

describe("parseLedger", () => {
  test("reads a full tug ledger without a problem", () => {
    const l = parseLedger(SAMPLE, "tug/signup.yaml");
    expect(l.problems).toEqual([]);
    expect(l.claims.map((c) => c.id)).toEqual([
      "signup/validation#clear-on-fix",
      "signup/validation#revalidate-on-change",
      "signup/api#returns-user",
      "signup/api#fake-keeps-contract",
      "signup/rules#required",
    ]);
    expect(l.retired).toEqual([
      {
        id: "signup/validation#validate-on-blur",
        ledger: "tug/signup.yaml",
        reason: "Validation now runs on every input change",
        replacedBy: "signup/validation#revalidate-on-change",
      },
    ]);
  });

  test("reads a claim's fields, with glue as default kind and optional tests", () => {
    const l = parseLedger(SAMPLE, "tug/signup.yaml");
    const [fix, order, boundary, contract, unit] = l.claims;
    expect(fix).toMatchObject({
      kind: "glue",
      text: "Fixing a field clears its error",
      source: 'defect "#412"',
      assumes: ["signup/rules#required", "signup/rules#format"],
      tests: [
        {
          file: "src/features/signup/useSignupForm.test.ts",
          name: "fixing email clears only the email error",
        },
      ],
    });
    expect(fix?.joins).toEqual([
      {
        in: "src/features/signup/useSignupForm.ts#onChange",
        file: "src/features/signup/useSignupForm.ts",
        symbol: "onChange",
        code: "validateField(field)",
        breaks: [],
        generate: true,
      },
    ]);
    expect(order?.joins[0]?.order).toEqual(["setValue", "validateField"]);
    expect(order?.tests).toEqual([]);
    expect(boundary?.kind).toBe("boundary");
    expect(boundary?.scope).toBe("e2e");
    expect(boundary?.fakes).toEqual(["apps/web/test/fakes/signup-server.ts"]);
    expect(contract?.contract).toBe("packages/contracts/signup.contract.ts");
    expect(contract?.against).toEqual([
      "apps/api/src/routes/signup.ts",
      "apps/web/test/fakes/signup-server.ts",
    ]);
    expect(unit).toMatchObject({
      kind: "unit",
      tests: [{ file: "src/features/signup/rules.test.ts" }],
    });
  });

  test("reads a seam's breaks and generate: false (accepting legacy joins:)", () => {
    const l = parseLedger(
      `area: a
claims:
  n#c:
    text: t
    source: impl
    joins:
      - in: src/x.ts#f
        code: g()
        breaks: ["", "h()"]
        generate: false
    tests: [tests/x.test.ts > f > calls g]
`,
      "confidence/a.yaml",
    );
    expect(l.problems).toEqual([]);
    expect(l.claims[0]?.joins[0]).toMatchObject({ breaks: ["", "h()"], generate: false });
    expect(l.claims[0]?.tests[0]).toEqual({
      file: "tests/x.test.ts",
      name: "f > calls g",
      raw: "tests/x.test.ts > f > calls g",
    });
  });

  test("a ledger that is not well formed is a problem, not a crash", () => {
    const bad = (text: string) => parseLedger(text, "tug/bad.yaml").problems;
    expect(bad("claims: [")[0]).toMatchObject({ code: "E100", level: "error" });
    expect(bad("claims: {}\n")[0]).toMatchObject({
      code: "E100",
      message: expect.stringContaining("area"),
    });
    expect(bad("area: a\nclaims:\n  nohash:\n    text: t\n")[0]).toMatchObject({
      code: "E100",
      claim: "a/nohash",
    });
    expect(
      bad("area: a\nclaims:\n  n#c:\n    seams:\n      - in: src/x.ts\n        code: g()\n")[0],
    ).toMatchObject({ code: "E100", message: expect.stringContaining("#") });
    expect(bad("area: a\nclaims:\n  n#c:\n    kind: part\n")[0]).toMatchObject({ code: "E100" });
  });

  test("a field the ledger does not know is a warning", () => {
    const p = parseLedger(
      "area: a\nclaims:\n  n#c:\n    source: impl\n    colour: red\n",
      "f.yaml",
    );
    expect(p.problems).toMatchObject([{ code: "W203", level: "warning", claim: "a/n#c" }]);
  });
});
