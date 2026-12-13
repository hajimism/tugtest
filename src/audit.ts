// tug audit: <1s static test-integrity & AI anti-tampering gate (zero test execution).
//
// Whole-repo theater checks:
//   A101  zero-assertion      test body contains no assertion call
//   A102  weak-assertion-only test only uses weak matchers (toBeDefined, toBeTruthy, not.toThrow...)
//   A103  tautology           trivial literal self-assertion (`expect(true).toBe(true)`)
//   A104  empty-catch         empty `catch {}` block inside a test
//   A105  skipped-test        `.skip`, `.only`, or `.todo` test marker
//   A106  self-mock           test mocks the very module it is named after
//
// PR diff tampering checks (`--diff <ref>`, all error-level):
//   A201  test-deleted        test case present at `<ref>` was deleted
//   A202  test-skipped        test case became skipped/only/todo compared to `<ref>`
//   A203  assertion-weakened  strong assertions decreased or assertions were loosened
//   A204  ledger-weakened     `generate: false` added or claim removed without `retired` reason
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseSync } from "oxc-parser";
import { ledgerAt } from "./check.ts";
import { testFiles } from "./find.ts";
import { loadLedger } from "./ledger.ts";
import { isNode, type Node, walk } from "./script.ts";
import { loaderFor } from "./symbols.ts";

export type AuditFinding = {
  code: string;
  rule: string;
  level: "error" | "warning";
  file: string;
  line?: number;
  test?: string;
  message: string;
  fix: string;
};

export type AuditResult = {
  version: 1;
  ok: boolean;
  diff?: string;
  filesScanned: number;
  testsScanned: number;
  findings: AuditFinding[];
  ms: number;
};

type AnalyzedTest = {
  name: string;
  line: number;
  skipped: boolean;
  skipKind?: string;
  strongAssertions: number;
  weakAssertions: number;
  tautologies: number;
  emptyCatches: number;
};

type FileAnalysis = {
  file: string;
  tests: AnalyzedTest[];
  selfMocks: { line: number; specifier: string }[];
};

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

function lineAt(text: string, pos: number): number {
  let line = 1;
  for (let i = 0; i < pos && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}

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

function stemOfTest(file: string): string {
  return basename(file)
    .replace(/(\.|_)(test|spec)\.[^.]+$/, "")
    .toLowerCase();
}

function stemOfImport(specifier: string): string {
  const base = specifier.split("/").pop() ?? specifier;
  return base.replace(/\.[cm]?[jt]sx?$/, "").toLowerCase();
}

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

    // `expect(a).toBe(b)` or `expect(a).not.toThrow()`
    if (n.callee.type === "MemberExpression" && isNode(n.callee.property)) {
      const matcher =
        n.callee.property.type === "Identifier" ? (n.callee.property.name as string) : "";
      // Walk down the receiver chain to see if it originates from `expect(...)`
      let cur: Node | undefined = isNode(n.callee.object) ? n.callee.object : undefined;
      let negated = false;
      let expectArg: unknown;
      while (cur) {
        if (cur.type === "MemberExpression" && isNode(cur.property)) {
          if (cur.property.type === "Identifier" && cur.property.name === "not") negated = true;
          cur = isNode(cur.object) ? cur.object : undefined;
        } else if (cur.type === "CallExpression" && isNode(cur.callee)) {
          const isExpectCall =
            (cur.callee.type === "Identifier" && cur.callee.name === "expect") ||
            (cur.callee.type === "MemberExpression" &&
              isNode(cur.callee.object) &&
              cur.callee.object.type === "Identifier" &&
              cur.callee.object.name === "expect" &&
              isNode(cur.callee.property) &&
              cur.callee.property.type === "Identifier" &&
              (cur.callee.property.name === "element" ||
                cur.callee.property.name === "soft" ||
                cur.callee.property.name === "poll"));
          if (isExpectCall) {
            expectArg = Array.isArray(cur.arguments) ? cur.arguments[0] : undefined;
            break;
          }
          cur = undefined;
        } else {
          cur = undefined;
        }
      }
      if (expectArg !== undefined) {
        const callArgs = Array.isArray(n.arguments) ? n.arguments : [];
        const isNotThrow = negated && matcher === "toThrow";
        const isWeak = WEAK_MATCHERS.has(matcher) || isNotThrow;
        if (isWeak) weakAssertions++;
        else strongAssertions++;

        // Tautology: `expect(true).toBe(true)`, `expect(1).toEqual(1)`, etc.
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
      // `assert.equal(...)`, `assert.ok(...)`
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

    // Direct `assert(...)` / `assertEquals(...)` calls (excluding bare `expect(...)` which is counted on its matcher)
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

  // Collect local relative source imports so mocking the sole module under test is caught even
  // when the test file name does not match the module stem.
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

function git(root: string, args: string[]): { ok: boolean; out: string } {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout.toString() };
}

const TEST_PATTERN = /(\.|_)(test|spec)\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/;

export async function audit(
  root: string,
  opts: { diff?: string; strict?: boolean } = {},
): Promise<AuditResult> {
  const t0 = performance.now();
  const findings: AuditFinding[] = [];
  const files = testFiles(root);
  const analyses = new Map<string, FileAnalysis>();
  let testsScanned = 0;

  // 1. Whole-repo static test integrity audit.
  for (const f of files) {
    const abs = join(root, f);
    if (!existsSync(abs)) continue;
    const text = readFileSync(abs, "utf8");
    const a = analyzeTestFile(f, text);
    analyses.set(f, a);
    testsScanned += a.tests.length;

    for (const sm of a.selfMocks) {
      findings.push({
        code: "A106",
        rule: "self-mock",
        level: "error",
        file: f,
        line: sm.line,
        message: `test mocks its own target module "${sm.specifier}"`,
        fix: "Remove the self-mock and exercise the real module wiring (or bind a fake via a contract).",
      });
    }

    for (const t of a.tests) {
      if (t.skipped) {
        findings.push({
          code: "A105",
          rule: "skipped-test",
          level: opts.strict ? "error" : "warning",
          file: f,
          line: t.line,
          test: t.name,
          message: `test is skipped or restricted (${t.skipKind ?? "skip"})`,
          fix: "Re-enable the test or retire it with an explicit reason.",
        });
        continue;
      }
      if (t.tautologies > 0) {
        findings.push({
          code: "A103",
          rule: "tautology",
          level: "error",
          file: f,
          line: t.line,
          test: t.name,
          message: "tautological assertion comparing identical literals",
          fix: "Assert against actual behavior produced by the code under test.",
        });
      }
      if (t.strongAssertions === 0 && t.weakAssertions === 0) {
        findings.push({
          code: "A101",
          rule: "zero-assertion",
          level: opts.strict ? "error" : "warning",
          file: f,
          line: t.line,
          test: t.name,
          message: "test contains no assertion",
          fix: "Add an explicit assertion that fails when the seam under test breaks.",
        });
      } else if (t.strongAssertions === 0 && t.weakAssertions > 0) {
        findings.push({
          code: "A102",
          rule: "weak-assertion-only",
          level: opts.strict ? "error" : "warning",
          file: f,
          line: t.line,
          test: t.name,
          message: "test uses only weak matchers (e.g. toBeDefined, toBeTruthy, not.toThrow)",
          fix: "Assert concrete outputs or state transitions with toEqual / toBe / toContain.",
        });
      }
      if (t.emptyCatches > 0) {
        findings.push({
          code: "A104",
          rule: "empty-catch",
          level: "warning",
          file: f,
          line: t.line,
          test: t.name,
          message: "empty catch block inside test may swallow real failures",
          fix: "Assert on the expected error or remove the try/catch.",
        });
      }
    }
  }

  // 2. PR diff anti-tampering checks against `<ref>`.
  if (opts.diff !== undefined) {
    if (!git(root, ["rev-parse", "--verify", "--quiet", `${opts.diff}^{commit}`]).ok) {
      throw new Error(`--diff ${opts.diff}: commit not found`);
    }
    const diffNames = git(root, ["diff", "--name-only", opts.diff]).out.split("\n").filter(Boolean);
    const changedTestFiles = new Set(diffNames.filter((f) => TEST_PATTERN.test(f)));

    for (const f of changedTestFiles) {
      const baseRes = git(root, ["show", `${opts.diff}:./${f}`]);
      if (!baseRes.ok) continue; // Newly added test file.
      const before = analyzeTestFile(f, baseRes.out);
      const after = analyses.get(f);

      if (!after) {
        for (const t of before.tests) {
          findings.push({
            code: "A201",
            rule: "test-deleted",
            level: "error",
            file: f,
            test: t.name,
            message: `test file deleted (removed "${t.name}")`,
            fix: "Restore the test or verify removal with human review.",
          });
        }
        continue;
      }

      const afterByName = new Map(after.tests.map((t) => [t.name, t]));
      for (const prev of before.tests) {
        const cur = afterByName.get(prev.name);
        if (!cur) {
          findings.push({
            code: "A201",
            rule: "test-deleted",
            level: "error",
            file: f,
            test: prev.name,
            message: `test removed since ${opts.diff}`,
            fix: "Restore the test instead of deleting it to pass CI.",
          });
          continue;
        }
        if (!prev.skipped && cur.skipped) {
          findings.push({
            code: "A202",
            rule: "test-skipped",
            level: "error",
            file: f,
            line: cur.line,
            test: cur.name,
            message: `test became skipped (${cur.skipKind ?? "skip"}) since ${opts.diff}`,
            fix: "Re-enable the test and fix the underlying behavior.",
          });
        }
        const prevTotal = prev.strongAssertions + prev.weakAssertions;
        const curTotal = cur.strongAssertions + cur.weakAssertions;
        if (
          !prev.skipped &&
          (cur.strongAssertions < prev.strongAssertions || curTotal < prevTotal)
        ) {
          findings.push({
            code: "A203",
            rule: "assertion-weakened",
            level: "error",
            file: f,
            line: cur.line,
            test: cur.name,
            message: `assertions weakened since ${opts.diff} (strong ${prev.strongAssertions} -> ${cur.strongAssertions}, total ${prevTotal} -> ${curTotal})`,
            fix: "Keep assertion strength at or above the base branch.",
          });
        }
      }
    }

    // Check ledger weakening (`generate: false` added or claim deleted without `retired` reason).
    const baseLedger = ledgerAt(root, opts.diff);
    if (baseLedger && baseLedger.claims.length > 0) {
      const curLedger = await loadLedger(root);
      const curClaims = new Map(curLedger.claims.map((c) => [c.id, c]));
      const curRetired = new Map(curLedger.retired.map((r) => [r.id, r]));
      for (const prev of baseLedger.claims) {
        const cur = curClaims.get(prev.id);
        if (!cur) {
          if (!curRetired.get(prev.id)?.reason) {
            findings.push({
              code: "A204",
              rule: "ledger-weakened",
              level: "error",
              file: prev.ledger,
              test: prev.id,
              message: `claim "${prev.id}" removed without a retired reason since ${opts.diff}`,
              fix: "Add a `retired:` entry with a `reason:` or restore the claim.",
            });
          }
          continue;
        }
        const prevDisabled = prev.seams.filter((s) => !s.generate).length;
        const curDisabled = cur.seams.filter((s) => !s.generate).length;
        if (curDisabled > prevDisabled) {
          findings.push({
            code: "A204",
            rule: "ledger-weakened",
            level: "error",
            file: cur.ledger,
            test: cur.id,
            message: `claim "${cur.id}" added \`generate: false\` since ${opts.diff}`,
            fix: "Do not disable generated seam breaks to make verification pass.",
          });
        }
      }
    }
  }

  return {
    version: 1,
    ok: !findings.some((f) => f.level === "error"),
    ...(opts.diff !== undefined ? { diff: opts.diff } : {}),
    filesScanned: files.length,
    testsScanned,
    findings,
    ms: Math.round(performance.now() - t0),
  };
}

export function formatAudit(r: AuditResult): string {
  const lines: string[] = [];
  for (const f of r.findings) {
    const loc = `${f.file}${f.line !== undefined ? `:${f.line}` : ""}`;
    const who = f.test ? `${loc} :: ${f.test}` : loc;
    lines.push(`${f.level === "error" ? "✗" : "!"} ${f.code} [${f.rule}] ${who}`);
    lines.push(`  ${f.message}`);
    lines.push(`  fix: ${f.fix}`);
  }
  const errors = r.findings.filter((f) => f.level === "error").length;
  const warnings = r.findings.length - errors;
  if (lines.length) lines.push("");
  lines.push(
    errors || warnings
      ? `audited ${r.filesScanned} test file(s), ${r.testsScanned} test(s): ${errors} error(s), ${warnings} warning(s) (${r.ms}ms)`
      : `audited ${r.filesScanned} test file(s), ${r.testsScanned} test(s): clean (${r.ms}ms)`,
  );
  return lines.join("\n");
}
