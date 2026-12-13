// Runs tests across Bun, Vitest, Jest, and Playwright, and parses JUnit XML / Jest JSON reports
// with a quote-aware XML scanner so `>` or `=>` inside assertion messages never corrupt parsing.
// Each named-test file runs with its own pattern to prevent cross-file false reach.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { TestRef } from "./ledger.ts";

export type RunnerKind = "bun" | "vitest" | "jest" | "playwright";
export type RunnerOption = RunnerKind | "auto";
export type FailureKind = "assertion" | "exception" | "timeout";

export type Case = {
  file: string;
  /** The describes, outside in, then the test's own name. */
  path: string[];
  status: "pass" | "fail" | "skip";
  kind?: FailureKind;
  message?: string;
  ms: number;
};

export type RunResult = {
  /** The named tests that ran (skipped ones left out). */
  cases: Case[];
  /** Named test files that reported no test at all: they failed to load. */
  unloaded: string[];
  exitCode: number | null;
  /** tug stopped the run: it went past the time allowed. */
  killed: boolean;
  ms: number;
  /** The last lines printed by the runner. */
  tail: string;
};

const TIMEOUT = /timed? ?out|timeout\b.*exceeded|exceeded.*timeout/i;
const ASSERTION = /AssertionError|\bexpect\s*\(/;

export function failureKind(type: string, message: string): FailureKind {
  if (type === "TimeoutError" || TIMEOUT.test(message)) return "timeout";
  if (type === "AssertionError" || ASSERTION.test(message)) return "assertion";
  return "exception";
}

const unxml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#10;/g, "\n")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");

type XmlTag = {
  name: string;
  closing: boolean;
  selfClosing: boolean;
  attrs: Record<string, string>;
  start: number;
  end: number;
};

/** Quote-aware XML tag tokenizer: handles `>` and `=>` inside double- or single-quoted attributes. */
function scanXmlTags(xml: string): XmlTag[] {
  const tags: XmlTag[] = [];
  let i = 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (xml[lt + 1] === "?" || xml[lt + 1] === "!") {
      const gt = xml.indexOf(">", lt + 2);
      i = gt < 0 ? n : gt + 1;
      continue;
    }
    let j = lt + 1;
    let quote: string | null = null;
    while (j < n) {
      const ch = xml[j] as string;
      if (quote !== null) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        break;
      }
      j++;
    }
    if (j >= n) break;
    const raw = xml.slice(lt + 1, j).trim();
    const tagEnd = j + 1;
    i = tagEnd;
    if (!raw) continue;
    const closing = raw.startsWith("/");
    const selfClosing = !closing && raw.endsWith("/");
    const inner = raw.slice(closing ? 1 : 0, selfClosing ? -1 : undefined).trim();
    const space = inner.search(/\s/);
    const name = space < 0 ? inner : inner.slice(0, space);
    const attrs: Record<string, string> = {};
    if (!closing && space >= 0) {
      let k = space;
      while (k < inner.length) {
        while (k < inner.length && /\s/.test(inner[k] as string)) k++;
        if (k >= inner.length) break;
        const eq = inner.indexOf("=", k);
        if (eq < 0) break;
        const key = inner.slice(k, eq).trim();
        let vStart = eq + 1;
        while (vStart < inner.length && /\s/.test(inner[vStart] as string)) vStart++;
        const q = inner[vStart];
        if (q === '"' || q === "'") {
          const vEnd = inner.indexOf(q, vStart + 1);
          if (vEnd < 0) break;
          attrs[key] = unxml(inner.slice(vStart + 1, vEnd));
          k = vEnd + 1;
        } else {
          let vEnd = vStart;
          while (vEnd < inner.length && !/\s/.test(inner[vEnd] as string)) vEnd++;
          attrs[key] = unxml(inner.slice(vStart, vEnd));
          k = vEnd;
        }
      }
    }
    tags.push({ name, closing, selfClosing, attrs, start: lt, end: tagEnd });
  }
  return tags;
}

const FILE_LIKE = /\.[cm]?[jt]sx?$/;

function realOrResolved(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

function normalizeCaseFile(raw: string, opts: { baseDir?: string; root?: string } = {}): string {
  let f = raw.replaceAll("\\", "/").replace(/^\.\//, "");
  if (opts.root && isAbsolute(f)) {
    const r1 = relative(opts.root, f).replaceAll("\\", "/");
    if (!r1.startsWith("..")) {
      f = r1;
    } else {
      const r2 = relative(realOrResolved(opts.root), realOrResolved(f)).replaceAll("\\", "/");
      if (!r2.startsWith("..")) f = r2;
    }
  }
  if (opts.baseDir) {
    const prefix = opts.baseDir.replaceAll("\\", "/").replace(/\/+$/, "");
    if (prefix && f && !isAbsolute(f) && f !== prefix && !f.startsWith(`${prefix}/`)) {
      f = `${prefix}/${f}`;
    }
  }
  return f;
}

/** Parses JUnit XML from Bun, Vitest, or Playwright into normalized Case records. */
export function parseJunit(xml: string, opts: { baseDir?: string; root?: string } = {}): Case[] {
  const cases: Case[] = [];
  const stack: { name: string; file?: string }[] = [];
  let current: Case | undefined;
  let openFailure: { type: string; message: string; bodyStart: number } | undefined;

  for (const tag of scanXmlTags(xml)) {
    if (tag.name === "testsuite") {
      if (tag.closing) stack.pop();
      else if (!tag.selfClosing) {
        stack.push({
          name: tag.attrs.name ?? "",
          ...(tag.attrs.file ? { file: tag.attrs.file } : {}),
        });
      }
    } else if (tag.name === "testcase") {
      if (tag.closing) {
        if (current) cases.push(current);
        current = undefined;
        openFailure = undefined;
      } else {
        const stackFile = [...stack].reverse().find((s) => s.file)?.file;
        const classFile =
          tag.attrs.classname && FILE_LIKE.test(tag.attrs.classname)
            ? tag.attrs.classname
            : undefined;
        const outerNameFile =
          stack[0]?.name && FILE_LIKE.test(stack[0].name) ? stack[0].name : undefined;
        const rawFile = tag.attrs.file ?? stackFile ?? classFile ?? outerNameFile ?? "";
        const rawName = tag.attrs.name ?? "";
        // Bun emits nested <testsuite> per describe; Vitest/Playwright join describes in testcase name.
        const describes = stack.slice(1).map((s) => s.name);
        const path =
          describes.length > 0
            ? [...describes, rawName]
            : rawName.includes(" > ") || rawName.includes(" › ")
              ? rawName.split(/\s*(?:>|›)\s*/).filter(Boolean)
              : [rawName];
        const c: Case = {
          file: normalizeCaseFile(rawFile, opts),
          path,
          status: "pass",
          ms: Math.round(Number(tag.attrs.time ?? 0) * 1000),
        };
        if (tag.selfClosing) cases.push(c);
        else current = c;
      }
    } else if (current && tag.name === "skipped" && !tag.closing) {
      current.status = "skip";
    } else if (current && (tag.name === "failure" || tag.name === "error")) {
      if (!tag.closing) {
        const type = tag.attrs.type ?? "Error";
        const message = (tag.attrs.message ?? "").trim();
        current.status = "fail";
        current.kind = failureKind(type, message);
        current.message = (current.kind === "assertion" ? message : `${type}: ${message}`).slice(
          0,
          1000,
        );
        if (!tag.selfClosing) openFailure = { type, message, bodyStart: tag.end };
      } else if (openFailure) {
        if (!openFailure.message) {
          const body = unxml(xml.slice(openFailure.bodyStart, tag.start)).trim();
          const kind = failureKind(openFailure.type, body);
          current.kind = kind;
          current.message = (kind === "assertion" ? body : `${openFailure.type}: ${body}`).slice(
            0,
            1000,
          );
        }
        openFailure = undefined;
      }
    }
  }
  if (current) cases.push(current);
  return cases;
}

type JestJson = {
  testResults?: {
    name?: string;
    status?: string;
    assertionResults?: {
      ancestorTitles?: string[];
      title?: string;
      status?: string;
      duration?: number | null;
      failureMessages?: string[];
    }[];
  }[];
};

/** Parses Jest's native `--json --outputFile=<path>` report (zero extra plugins needed). */
export function parseJestJson(text: string, root: string): Case[] {
  let doc: JestJson;
  try {
    doc = JSON.parse(text) as JestJson;
  } catch {
    return [];
  }
  const cases: Case[] = [];
  for (const suite of doc.testResults ?? []) {
    const file = normalizeCaseFile(suite.name ?? "", { root });
    for (const a of suite.assertionResults ?? []) {
      const path = [...(a.ancestorTitles ?? []), a.title ?? ""];
      const ms = Math.round(Number(a.duration ?? 0));
      if (a.status === "passed") {
        cases.push({ file, path, status: "pass", ms });
      } else if (a.status === "failed") {
        const rawMsg = (a.failureMessages?.[0] ?? "").trim();
        const cleaned = rawMsg.replace(/^Error:\s*/, "");
        const type = /^(\w+Error):/.exec(rawMsg)?.[1] ?? "Error";
        const kind = failureKind(type, rawMsg);
        cases.push({
          file,
          path,
          status: "fail",
          kind,
          message: (kind === "assertion" ? cleaned : rawMsg).slice(0, 1000),
          ms,
        });
      } else {
        cases.push({ file, path, status: "skip", ms });
      }
    }
  }
  return cases;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const norm = (f: string) => f.replaceAll("\\", "/").replace(/^\.\//, "");
const arg = (f: string) => (f.startsWith("/") ? f : `./${norm(f)}`);
const parts = (t: TestRef) =>
  t.name === undefined ? [] : t.name.split(" > ").map((s) => s.trim());

export type Invocation = { files: string[]; pattern?: string };

/**
 * Splits invocations cleanly:
 * - Whole-file refs run together with no pattern.
 * - Named refs are grouped *per file*, so a test name pattern from file A never triggers a
 *   same-named test in file B (preventing cross-file false reach).
 */
export function invocations(tests: TestRef[]): Invocation[] {
  const whole = [...new Set(tests.filter((t) => t.name === undefined).map((t) => norm(t.file)))];
  const byFile = new Map<string, Set<string>>();
  for (const t of tests) {
    const f = norm(t.file);
    if (t.name === undefined || whole.includes(f)) continue;
    const set = byFile.get(f) ?? new Set<string>();
    set.add(parts(t).join(" "));
    byFile.set(f, set);
  }
  const out: Invocation[] = [];
  for (const [f, names] of byFile) {
    out.push({
      files: [arg(f)],
      pattern: `^(?:${[...names].map(escapeRegex).join("|")})( |$)`,
    });
  }
  if (whole.length) out.push({ files: whole.map(arg) });
  return out;
}

/** The cases a ref names: the whole file, or the tests at or under its describe path. */
export function selects(t: TestRef, c: Case): boolean {
  if (norm(c.file) !== norm(t.file)) return false;
  const want = parts(t);
  return want.every((w, i) => c.path[i] === w);
}

const IMPORT_BUN = /from\s+["']bun:test["']/;
const IMPORT_VITEST = /from\s+["']vitest(?:\/[^"']*)?["']/;
const IMPORT_PLAYWRIGHT = /from\s+["']@playwright\/test["']/;
const IMPORT_JEST = /from\s+["']@jest\/globals["']/;

export function detectRunner(dir: string): RunnerKind {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
      devDependencies?: Record<string, string>;
      dependencies?: Record<string, string>;
    };
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const testScript = pkg.scripts?.test ?? "";
    if (testScript.includes("bun test")) return "bun";
    if (testScript.includes("vitest") || deps.vitest) return "vitest";
    if (testScript.includes("playwright") || deps["@playwright/test"]) return "playwright";
    if (testScript.includes("jest") || deps.jest) return "jest";
  } catch {}
  return "bun";
}

/** Walks up from `file`'s directory to `root` to find the nearest package.json directory. */
function nearestPackageBaseDir(root: string, file: string): string {
  const absRoot = resolve(root);
  let cur = dirname(resolve(absRoot, file));
  while (cur.startsWith(absRoot)) {
    if (existsSync(join(cur, "package.json"))) {
      return cur === absRoot ? "" : relative(absRoot, cur).replaceAll("\\", "/");
    }
    if (cur === absRoot) break;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return "";
}

/** Detects the runner and subpackage `baseDir` for a single test file (supports mixed monorepos). */
export function detectRunnerForFile(
  root: string,
  file: string,
): { runner: RunnerKind; baseDir: string } {
  const baseDir = nearestPackageBaseDir(root, file);
  let text = "";
  try {
    text = readFileSync(join(root, file), "utf8");
  } catch {}
  if (IMPORT_BUN.test(text)) return { runner: "bun", baseDir };
  if (IMPORT_VITEST.test(text)) return { runner: "vitest", baseDir };
  if (IMPORT_PLAYWRIGHT.test(text)) return { runner: "playwright", baseDir };
  if (IMPORT_JEST.test(text)) return { runner: "jest", baseDir };
  const pkgDir = baseDir ? join(root, baseDir) : root;
  return { runner: detectRunner(pkgDir), baseDir };
}

/** Checks whether the binary for `runner` is available locally (always true for `bun`). */
export function hasLocalRunnerBin(root: string, baseDir: string, runner: RunnerKind): boolean {
  if (runner === "bun") return true;
  const subBin = baseDir ? join(root, baseDir, "node_modules", ".bin", runner) : "";
  if (subBin && existsSync(subBin)) return true;
  return existsSync(join(root, "node_modules", ".bin", runner));
}

function resolveBin(root: string, baseDir: string, runner: Exclude<RunnerKind, "bun">): string[] {
  const subBin = baseDir ? join(root, baseDir, "node_modules", ".bin", runner) : "";
  if (subBin && existsSync(subBin)) return [subBin];
  const rootBin = join(root, "node_modules", ".bin", runner);
  if (existsSync(rootBin)) return [rootBin];
  return ["bunx", runner];
}

export function buildRunnerCommand(
  runner: RunnerKind,
  inv: Invocation,
  reportFile: string,
  binPrefix?: string[],
): string[] {
  if (runner === "vitest") {
    const cmd = [...(binPrefix ?? ["bunx", "vitest"]), "run", ...inv.files];
    if (inv.pattern !== undefined) cmd.push("-t", inv.pattern);
    cmd.push("--reporter=junit", `--outputFile=${reportFile}`);
    return cmd;
  }
  if (runner === "jest") {
    const cmd = [
      ...(binPrefix ?? ["bunx", "jest"]),
      "--ci",
      "--json",
      `--outputFile=${reportFile}`,
      "--runTestsByPath",
      ...inv.files,
    ];
    if (inv.pattern !== undefined) cmd.push("-t", inv.pattern);
    return cmd;
  }
  if (runner === "playwright") {
    const cmd = [...(binPrefix ?? ["bunx", "playwright"]), "test", ...inv.files];
    if (inv.pattern !== undefined) cmd.push("--grep", inv.pattern);
    cmd.push("--reporter=junit");
    return cmd;
  }
  const cmd = ["bun", "test", ...inv.files];
  if (inv.pattern !== undefined) cmd.push("--test-name-pattern", inv.pattern);
  cmd.push("--reporter=junit", `--reporter-outfile=${reportFile}`);
  return cmd;
}

export type RunOptions = {
  timeoutMs: number;
  env: Record<string, string>;
  scratch: string;
  runner?: RunnerOption;
};

let reports = 0;

function stripBaseDir(file: string, baseDir: string): string {
  const f = norm(file);
  if (!baseDir) return f;
  const prefix = `${norm(baseDir).replace(/\/+$/, "")}/`;
  return f.startsWith(prefix) ? f.slice(prefix.length) : f;
}

export async function runTests(
  cwd: string,
  tests: TestRef[],
  opts: RunOptions,
): Promise<RunResult> {
  mkdirSync(opts.scratch, { recursive: true });
  const mode = opts.runner ?? "auto";
  const started = performance.now();
  const all: Case[] = [];
  let exitCode: number | null = 0;
  let killed = false;
  const tails: string[] = [];

  // Group tests by (runner, baseDir) so mixed monorepos execute each package in its own cwd.
  const groups = new Map<string, { runner: RunnerKind; baseDir: string; refs: TestRef[] }>();
  for (const t of tests) {
    const detected =
      mode === "auto"
        ? detectRunnerForFile(cwd, t.file)
        : { runner: mode, baseDir: mode === "bun" ? "" : nearestPackageBaseDir(cwd, t.file) };
    const key = `${detected.runner}\0${detected.baseDir}`;
    const g = groups.get(key) ?? { ...detected, refs: [] };
    g.refs.push({
      ...t,
      file: stripBaseDir(t.file, detected.baseDir),
    });
    groups.set(key, g);
  }

  for (const g of groups.values()) {
    const execCwd = g.baseDir ? join(cwd, g.baseDir) : cwd;
    const binPrefix = g.runner === "bun" ? undefined : resolveBin(cwd, g.baseDir, g.runner);
    const ext = g.runner === "jest" ? "json" : "xml";
    for (const inv of invocations(g.refs)) {
      const report = join(opts.scratch, `report-${process.pid}-${reports++}.${ext}`);
      rmSync(report, { force: true });
      const cmd = buildRunnerCommand(g.runner, inv, report, binPrefix);
      const extraEnv: Record<string, string> =
        g.runner === "playwright" ? { PLAYWRIGHT_JUNIT_OUTPUT_NAME: report } : {};
      const proc = Bun.spawn(cmd, {
        cwd: execCwd,
        env: { ...process.env, ...opts.env, ...extraEnv },
        stdout: "pipe",
        stderr: "pipe",
      });
      const timer = setTimeout(() => {
        killed = true;
        proc.kill("SIGKILL");
      }, opts.timeoutMs);
      const [out, err] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ]);
      const code = await proc.exited;
      clearTimeout(timer);
      if (code !== 0) exitCode = code;
      tails.push(`${out}\n${err}`.trim());
      if (existsSync(report)) {
        const body = readFileSync(report, "utf8");
        const parsed =
          g.runner === "jest"
            ? parseJestJson(body, cwd)
            : parseJunit(body, { baseDir: g.baseDir, root: cwd });
        all.push(...parsed);
      }
    }
  }

  const cases = all.filter((c) => c.status !== "skip" && tests.some((t) => selects(t, c)));
  const files = [...new Set(tests.map((t) => norm(t.file)))];
  const unloaded = killed
    ? []
    : files.filter((f) => exitCode !== 0 && !all.some((c) => norm(c.file) === f));
  return {
    cases,
    unloaded,
    exitCode,
    killed,
    ms: Math.round(performance.now() - started),
    tail: tails.join("\n").split("\n").slice(-20).join("\n"),
  };
}
