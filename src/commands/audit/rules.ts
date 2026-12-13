// Pure audit finding types and rule evaluation (A101-A106) for `tug audit`.
import type { FileAnalysis } from "./analyze.ts";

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

export function findingsForFile(a: FileAnalysis, strict: boolean): AuditFinding[] {
  const findings: AuditFinding[] = [];
  for (const sm of a.selfMocks) {
    findings.push({
      code: "A106",
      rule: "self-mock",
      level: "error",
      file: a.file,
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
        level: strict ? "error" : "warning",
        file: a.file,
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
        file: a.file,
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
        level: strict ? "error" : "warning",
        file: a.file,
        line: t.line,
        test: t.name,
        message: "test contains no assertion",
        fix: "Add an explicit assertion that fails when the seam under test breaks.",
      });
    } else if (t.strongAssertions === 0 && t.weakAssertions > 0) {
      findings.push({
        code: "A102",
        rule: "weak-assertion-only",
        level: strict ? "error" : "warning",
        file: a.file,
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
        file: a.file,
        line: t.line,
        test: t.name,
        message: "empty catch block inside test may swallow real failures",
        fix: "Assert on the expected error or remove the try/catch.",
      });
    }
  }
  return findings;
}
