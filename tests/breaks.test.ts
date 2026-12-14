import { describe, expect, test } from "bun:test";
import {
  applyEdit,
  generateBreaks,
  generateOrderBreaks,
  ledgerBreak,
  validity,
} from "../src/ast/breaks.ts";
import { findSymbol, locateCode, parseSource } from "../src/ast/source.ts";

function region(text: string, symbol: string, code: string, file = "src/x.ts") {
  const s = findSymbol(parseSource(file, text), symbol);
  if (!s.ok) throw new Error(s.reason);
  const loc = locateCode(text, s.symbol, code);
  if (!loc.ok) throw new Error(loc.reason);
  return loc;
}

/** Every generated break of `code`, as the code it leaves in place of the seam's code. */
function broken(
  text: string,
  symbol: string,
  code: string,
  opts?: { excludeArid?: boolean },
  file = "src/x.ts",
) {
  const loc = region(text, symbol, code, file);
  return generateBreaks(file, text, loc, opts).map((b) => {
    const out = applyEdit(text, b.edit);
    return {
      kind: b.kind,
      code: out.slice(loc.start, out.length - (text.length - loc.end)),
    };
  });
}

describe("generateBreaks", () => {
  test("a call made for its effect is deleted", () => {
    const text = "function f(rooms) {\n  rooms.reclamp();\n  done();\n}\n";
    expect(broken(text, "f", "rooms.reclamp();")).toEqual([{ kind: "delete-call", code: "" }]);
  });

  test("an awaited call made for its effect is deleted", () => {
    const text = "async function f(live, e) {\n  await live(e);\n}\n";
    expect(broken(text, "f", "await live(e);")).toEqual([{ kind: "delete-call", code: "" }]);
  });

  test("a value-returning call assigned to a variable is bypassed (dataflow seam)", () => {
    const text =
      'import { normalize } from "./norm.ts";\nfunction f(raw: string) {\n  const clean = normalize(raw);\n  return clean;\n}\n';
    expect(broken(text, "f", "const clean = normalize(raw);")).toEqual([
      { kind: "replace-call", code: "const clean = raw;" },
    ]);
  });

  test("an imported multi-arg value call is replaced with undefined and flagged as boundary", () => {
    const text =
      'import { build } from "./build.ts";\nfunction f(a: number, b: number) {\n  const res = build(a, b);\n  return res;\n}\n';
    const loc = region(text, "f", "const res = build(a, b);");
    const bs = generateBreaks("src/x.ts", text, loc);
    expect(bs.map((b) => [b.kind, b.boundary])).toEqual([["replace-call", true]]);
  });

  test("a JSX attribute is deleted and flagged as boundary", () => {
    const text = "export function View({ id }: { id: string }) {\n  return <Card id={id} />;\n}\n";
    expect(broken(text, "View", "<Card id={id} />", undefined, "src/x.tsx")).toEqual([
      { kind: "delete-jsx-prop", code: "<Card />" },
    ]);
  });

  test("arid logging statements are excluded only when excludeArid is true", () => {
    const text =
      'function f(x: number) {\n  console.log("debug", x);\n  save(x);\n  new Worker("w.js");\n}\n';
    const s = findSymbol(parseSource("src/x.ts", text), "f");
    if (!s.ok) throw new Error(s.reason);
    const filtered = generateBreaks("src/x.ts", text, s.symbol, { excludeArid: true });
    expect(filtered.map((b) => text.slice(b.edit.start, b.edit.end))).toEqual([
      "save(x);",
      'new Worker("w.js");',
    ]);
    const unfiltered = generateBreaks("src/x.ts", text, s.symbol);
    expect(unfiltered.map((b) => text.slice(b.edit.start, b.edit.end))).toContain(
      'console.log("debug", x);',
    );
  });

  test("a condition loses each term, and is made false and true", () => {
    const text =
      "function f(rail, p) {\n  if (!rail.available() || p.isOpen()) {\n    return;\n  }\n}\n";
    expect(broken(text, "f", "if (!rail.available() || p.isOpen()) {")).toEqual([
      { kind: "drop-term", code: "if (p.isOpen()) {" },
      { kind: "drop-term", code: "if (!rail.available()) {" },
      { kind: "false", code: "if (false) {" },
      { kind: "true", code: "if (true) {" },
    ]);
  });

  test("an assignment statement is deleted", () => {
    const text = "function f(plugin, deck) {\n  plugin.hungOn = deck.name;\n}\n";
    expect(broken(text, "f", "plugin.hungOn = deck.name;")).toEqual([
      { kind: "delete-assignment", code: "" },
    ]);
  });

  test("a value passed in an object loses its property, comma and all", () => {
    const text =
      "function f(flags) {\n  return run({\n    sheet: flags.sheet,\n    at: 1,\n  });\n}\n";
    expect(broken(text, "f", "sheet: flags.sheet,")).toEqual([
      { kind: "delete-property", code: "" },
    ]);
  });

  test("a return gives back nothing", () => {
    const text = 'function isKey(event) {\n  return isLetterKey(event, "s");\n}\n';
    expect(broken(text, "isKey", 'return isLetterKey(event, "s");')).toEqual([
      { kind: "return-early", code: "return;" },
    ]);
  });

  test("code inside a template string is broken as the script the string holds", () => {
    const text = `export function script(): string {
  return \`(() => {
  const go = \${JSON.stringify("x")};
  const live = window["dekLive"];
  if (typeof live === "function") {
    live(go);
  }
})();\`;
}
`;
    expect(broken(text, "script", 'if (typeof live === "function") {')).toEqual([
      { kind: "false", code: "if (false) {" },
      { kind: "true", code: "if (true) {" },
    ]);
    expect(broken(text, "script", "    live(go);\n")).toEqual([
      { kind: "delete-call", code: "    \n" },
    ]);
  });
});

describe("generateOrderBreaks", () => {
  test("swaps adjacent declared calls in order", () => {
    const text =
      "export function onChange(f: string, v: string) {\n  setValue(f, v);\n  validateField(f);\n}\n";
    const s = findSymbol(parseSource("src/x.ts", text), "onChange");
    if (!s.ok) throw new Error(s.reason);
    const bs = generateOrderBreaks("src/x.ts", text, s.symbol, ["setValue", "validateField"]);
    expect(bs).toHaveLength(1);
    const first = bs[0];
    if (!first) throw new Error("expected one order break");
    const swapped = applyEdit(text, first.edit);
    expect(swapped).toContain("validateField(f);\n  setValue(f, v);");
  });
});

describe("validity", () => {
  test("a ledger break that does not parse is invalid", () => {
    const text = 'function f(e) {\n  return isLetterKey(e, "s");\n}\n';
    const loc = region(text, "f", 'return isLetterKey(e, "s");');
    const b = ledgerBreak(loc, "return isLetterKey(e,;");
    expect(validity("src/x.ts", text, b.edit)).toBeString();
    expect(validity("src/x.ts", text, ledgerBreak(loc, "").edit)).toBeUndefined();
  });

  test("a break that leaves the TS file valid but the script in its template string broken is invalid", () => {
    const text =
      "export function script(): string {\n  return `(() => {\n  if (ok) {\n    go();\n  }\n})();`;\n}\n";
    const loc = region(text, "script", "if (ok) {");
    expect(validity("src/x.ts", text, ledgerBreak(loc, "if (ok {").edit)).toBeString();
    expect(validity("src/x.ts", text, ledgerBreak(loc, "if (!ok) {").edit)).toBeUndefined();
  });
});

test("bypasses a unary transformation before member access without changing precedence", () => {
  const expr = "clean(flag ? raw : fallback).split(delim)";
  expect(broken(`function f(){return ${expr};}`, "f", expr)).toContainEqual({
    kind: "replace-call",
    code: "(flag ? raw : fallback).split(delim)",
  });
  for (const code of ["clean(...args).x", "clean(a,b).x", "clean?.(a).x", "clean().x"]) {
    expect(broken(`function f(){return ${code};}`, "f", code)).toEqual([]);
  }
});
