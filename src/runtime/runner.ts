// Test invocation planning and multi-runner subprocess execution (Bun, Vitest, Jest, Playwright).
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { RunnerKind, RunnerOption, TestRef } from "../core/types.ts";
import { detectRunnerForFile, nearestPackageBaseDir, resolveBin } from "./detect.ts";
import { type Case, parseJestJson, parseJunit, type RunResult } from "./report.ts";

type Invocation = { files: string[]; pattern?: string };

type RunOptions = {
  timeoutMs: number;
  env: Record<string, string>;
  scratch: string;
  runner?: RunnerOption;
};

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const norm = (f: string) => f.replaceAll("\\", "/").replace(/^\.\//, "");
const arg = (f: string) => (f.startsWith("/") ? f : `./${norm(f)}`);
const parts = (t: TestRef) =>
  t.name === undefined ? [] : t.name.split(" > ").map((s) => s.trim());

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
function selects(t: TestRef, c: Case): boolean {
  if (norm(c.file) !== norm(t.file)) return false;
  const want = parts(t);
  return want.every((w, i) => c.path[i] === w);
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

let reports = 0;

function stripBaseDir(file: string, baseDir: string): string {
  const f = norm(file);
  if (!baseDir) return f;
  const prefix = `${norm(baseDir).replace(/\/+$/, "")}/`;
  return f.startsWith(prefix) ? f.slice(prefix.length) : f;
}

function realOrResolved(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

export async function runTests(
  cwd: string,
  tests: TestRef[],
  opts: RunOptions,
): Promise<RunResult> {
  mkdirSync(opts.scratch, { recursive: true });
  const mode = opts.runner ?? "auto";
  const realRoot = realOrResolved(cwd);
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
        rmSync(report, { force: true });
        const parsed =
          g.runner === "jest"
            ? parseJestJson(body, cwd, realRoot)
            : parseJunit(body, { baseDir: g.baseDir, root: cwd, realRoot });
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
