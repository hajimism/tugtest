// Pure AST static test-integrity analyzer for `tug audit` (A101-A106, zero filesystem I/O).
import { basename } from "node:path";
import { parseSync } from "oxc-parser";
import { isNode, type Node, walk } from "../../ast/script.ts";
import { loaderFor } from "../../ast/source.ts";
import { lineAt } from "../../core/text.ts";

type AnalyzedTest = {
  name: string;
  renameKey?: string;
  line: number;
  skipped: boolean;
  skipKind?: string;
  strongAssertions: number;
  weakAssertions: number;
  tautologies: number;
  emptyCatches: number;
};

export type FileAnalysis = {
  file: string;
  tests: AnalyzedTest[];
  selfMocks: { line: number; specifier: string }[];
};

const TEST_PATTERN = /(\.|_)(test|spec)\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/;
const TEST_FN = new Set(["test", "it"]);
const SKIP_MODIFIERS = new Set(["skip", "only", "todo", "skipIf", "if"]);
const WEAK_MATCHERS = new Set(["toBeDefined", "toBeTruthy", "toBeFalsy", "toExist", "not"]);
const ASSERT_CALLEES = new Set([
  "expect",
  "assert",
  "assertEquals",
  "assertStrictEquals",
  "assertMatch",
  "assertRejects",
  "assertThrows",
  "expectTypeOf",
]);

function stringValue(n: unknown): string | undefined {
  if (!isNode(n)) return undefined;
  if (n.type === "Literal" && typeof n.value === "string") return n.value;
  if (
    n.type === "TemplateLiteral" &&
    Array.isArray(n.expressions) &&
    n.expressions.length === 0 &&
    Array.isArray(n.quasis) &&
    n.quasis.length === 1
  ) {
    const q = n.quasis[0] as { value?: { cooked?: string; raw?: string } };
    return q.value?.cooked ?? q.value?.raw;
  }
  return undefined;
}

function literalKey(n: unknown): string | undefined {
  if (!isNode(n)) return undefined;
  if (n.type === "Literal") return `${typeof n.value}:${JSON.stringify(n.value)}`;
  if (n.type === "Identifier" && n.name === "undefined") return "undefined:undefined";
  return undefined;
}

const stemOfTest = (file: string) =>
  basename(file)
    .replace(/(\.|_)(test|spec)\.[^.]+$/, "")
    .toLowerCase();

const stemOfImport = (specifier: string) => {
  const base = specifier.split("/").pop() ?? specifier;
  return base.replace(/\.[cm]?[jt]sx?$/, "").toLowerCase();
};

function isMockCall(n: Node): string | undefined {
  if (n.type !== "CallExpression" || !isNode(n.callee)) return undefined;
  const callee = n.callee;
  let matched = false;
  if (callee.type === "MemberExpression" && isNode(callee.object) && isNode(callee.property)) {
    const obj = callee.object.type === "Identifier" ? (callee.object.name as string) : "";
    const prop = callee.property.type === "Identifier" ? (callee.property.name as string) : "";
    if (
      (obj === "mock" && prop === "module") ||
      ((obj === "vi" || obj === "jest") && (prop === "mock" || prop === "doMock"))
    ) {
      matched = true;
    }
  }
  if (!matched) return undefined;
  const args = Array.isArray(n.arguments) ? n.arguments : [];
  return stringValue(args[0]);
}

function testCallInfo(n: Node): { kind: "describe" | "test"; skipKind?: string } | undefined {
  if (n.type !== "CallExpression" || !isNode(n.callee)) return undefined;
  const c = n.callee;
  if (c.type === "Identifier") {
    const name = c.name as string;
    if (name === "describe") return { kind: "describe" };
    if (TEST_FN.has(name)) return { kind: "test" };
    if (name === "xtest" || name === "xit") return { kind: "test", skipKind: name };
    if (name === "ftest" || name === "fit") return { kind: "test", skipKind: name };
    return undefined;
  }
  // Curried conditional modifiers like `test.skipIf(cond)("title", fn)` or `describe.if(cond)("title", fn)`.
  if (c.type === "CallExpression" && isNode(c.callee)) {
    const inner = c.callee;
    if (inner.type === "MemberExpression" && isNode(inner.object) && isNode(inner.property)) {
      const base = inner.object.type === "Identifier" ? (inner.object.name as string) : undefined;
      const mod =
        inner.property.type === "Identifier" ? (inner.property.name as string) : undefined;
      if (base && mod && (mod === "skipIf" || mod === "if")) {
        if (base === "describe") return { kind: "describe", skipKind: mod };
        if (TEST_FN.has(base)) return { kind: "test", skipKind: mod };
      }
    }
    return undefined;
  }
  if (c.type === "MemberExpression" && isNode(c.object) && isNode(c.property)) {
    const base = c.object.type === "Identifier" ? (c.object.name as string) : undefined;
    const mod = c.property.type === "Identifier" ? (c.property.name as string) : undefined;
    if (!base || !mod || mod === "skipIf" || mod === "if") return undefined;
    if (base === "describe" && SKIP_MODIFIERS.has(mod)) return { kind: "describe", skipKind: mod };
    if (TEST_FN.has(base) && SKIP_MODIFIERS.has(mod)) return { kind: "test", skipKind: mod };
  }
  return undefined;
}

function isExpectCallee(callee: Node): boolean {
  if (callee.type === "Identifier" && callee.name === "expect") return true;
  if (
    callee.type === "MemberExpression" &&
    isNode(callee.object) &&
    callee.object.type === "Identifier" &&
    callee.object.name === "expect" &&
    isNode(callee.property) &&
    callee.property.type === "Identifier"
  ) {
    return (
      callee.property.name === "element" ||
      callee.property.name === "soft" ||
      callee.property.name === "poll"
    );
  }
  return false;
}

function analyzeBody(body: Node): Omit<AnalyzedTest, "name" | "line" | "skipped" | "skipKind"> {
  let strongAssertions = 0;
  let weakAssertions = 0;
  let tautologies = 0;
  let emptyCatches = 0;

  walk(body, (n) => {
    if (n.type === "CatchClause" && isNode(n.body) && Array.isArray(n.body.body)) {
      if (n.body.body.length === 0) emptyCatches++;
    }
    if (n.type !== "CallExpression" || !isNode(n.callee)) return;

    if (n.callee.type === "MemberExpression" && isNode(n.callee.property)) {
      const matcher =
        n.callee.property.type === "Identifier" ? (n.callee.property.name as string) : "";
      let cur: Node | undefined = isNode(n.callee.object) ? n.callee.object : undefined;
      let negated = false;
      let expectArg: unknown;
      while (cur) {
        if (cur.type === "MemberExpression" && isNode(cur.property)) {
          if (cur.property.type === "Identifier" && cur.property.name === "not") negated = true;
          cur = isNode(cur.object) ? cur.object : undefined;
        } else if (
          cur.type === "CallExpression" &&
          isNode(cur.callee) &&
          isExpectCallee(cur.callee)
        ) {
          expectArg = Array.isArray(cur.arguments) ? cur.arguments[0] : undefined;
          break;
        } else {
          cur = undefined;
        }
      }
      if (expectArg !== undefined) {
        const callArgs = Array.isArray(n.arguments) ? n.arguments : [];
        const isWeak = WEAK_MATCHERS.has(matcher) || (negated && matcher === "toThrow");
        if (isWeak) weakAssertions++;
        else strongAssertions++;

        if (
          !negated &&
          (matcher === "toBe" || matcher === "toEqual" || matcher === "toStrictEqual") &&
          callArgs.length === 1
        ) {
          const lhs = literalKey(expectArg);
          const rhs = literalKey(callArgs[0]);
          if (lhs !== undefined && lhs === rhs) tautologies++;
        }
        return;
      }
      if (
        isNode(n.callee.object) &&
        n.callee.object.type === "Identifier" &&
        n.callee.object.name === "assert"
      ) {
        if (matcher === "ok") weakAssertions++;
        else strongAssertions++;
        return;
      }
    }

    if (n.callee.type === "Identifier") {
      const name = n.callee.name as string;
      if (ASSERT_CALLEES.has(name) && name !== "expect") {
        if (name === "assert") weakAssertions++;
        else strongAssertions++;
      }
    }
  });

  return { strongAssertions, weakAssertions, tautologies, emptyCatches };
}

export function analyzeTestFile(file: string, text: string): FileAnalysis {
  const r = parseSync(file, text, { lang: loaderFor(file) });
  const program = r.program as unknown as Node;
  const tests: AnalyzedTest[] = [];
  const selfMocks: { line: number; specifier: string }[] = [];
  const targetStem = stemOfTest(file);

  const localImports = new Set<string>();
  const body = Array.isArray(program.body) ? program.body : [];
  for (const stmt of body) {
    if (
      isNode(stmt) &&
      stmt.type === "ImportDeclaration" &&
      isNode(stmt.source) &&
      typeof stmt.source.value === "string" &&
      stmt.source.value.startsWith(".") &&
      !TEST_PATTERN.test(stmt.source.value)
    ) {
      localImports.add(stemOfImport(stmt.source.value));
    }
  }
  const soleImportStem = localImports.size === 1 ? [...localImports][0] : undefined;

  const visit = (v: unknown, describes: string[], skippedOuter: boolean) => {
    if (Array.isArray(v)) {
      for (const x of v) visit(x, describes, skippedOuter);
      return;
    }
    if (!isNode(v)) return;

    const mocked = isMockCall(v);
    if (mocked?.startsWith(".")) {
      const mockedStem = stemOfImport(mocked);
      if (
        mockedStem === targetStem ||
        (soleImportStem !== undefined && mockedStem === soleImportStem)
      ) {
        selfMocks.push({ line: lineAt(text, v.start), specifier: mocked });
      }
    }

    const info = testCallInfo(v);
    if (info) {
      const args = Array.isArray(v.arguments) ? v.arguments : [];
      const title = stringValue(args[0]) ?? "<unnamed>";
      const fn = args.find(
        (a) =>
          isNode(a) && (a.type === "ArrowFunctionExpression" || a.type === "FunctionExpression"),
      ) as Node | undefined;
      const isSkipped = skippedOuter || info.skipKind !== undefined;
      if (info.kind === "describe") {
        if (fn && isNode(fn.body)) visit(fn.body, [...describes, title], isSkipped);
        return;
      }
      const fullName = [...describes, title].join(" > ");
      const stats =
        fn && isNode(fn.body)
          ? analyzeBody(fn.body)
          : { strongAssertions: 0, weakAssertions: 0, tautologies: 0, emptyCatches: 0 };
      tests.push({
        name: fullName,
        ...(fn &&
        isNode(args[0]) &&
        title !== "<unnamed>" &&
        !describes.includes("<unnamed>") &&
        !isSkipped
          ? {
              renameKey: JSON.stringify([
                describes,
                text.slice(v.start, args[0].start),
                text.slice(args[0].end, v.end),
              ]),
            }
          : {}),
        line: lineAt(text, v.start),
        skipped: isSkipped,
        ...(info.skipKind ? { skipKind: info.skipKind } : {}),
        ...stats,
      });
      return;
    }

    for (const [k, child] of Object.entries(v)) {
      if (k === "type" || k === "start" || k === "end") continue;
      if (typeof child === "object" && child !== null) visit(child, describes, skippedOuter);
    }
  };

  visit(program, [], false);
  return { file, tests, selfMocks };
}
