// Per-file runner detection and monorepo subpackage `baseDir` / local binary resolution.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import type { RunnerKind } from "../core/types.ts";

const IMPORT_BUN = /from\s+["']bun:test["']/;
const IMPORT_VITEST = /from\s+["']vitest(?:\/[^"']*)?["']/;
const IMPORT_PLAYWRIGHT = /from\s+["']@playwright\/test["']/;
const IMPORT_JEST = /from\s+["']@jest\/globals["']/;

function detectRunner(dir: string): RunnerKind {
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
export function nearestPackageBaseDir(root: string, file: string): string {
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

export function resolveBin(
  root: string,
  baseDir: string,
  runner: Exclude<RunnerKind, "bun">,
): string[] {
  const subBin = baseDir ? join(root, baseDir, "node_modules", ".bin", runner) : "";
  if (subBin && existsSync(subBin)) return [subBin];
  const rootBin = join(root, "node_modules", ".bin", runner);
  if (existsSync(rootBin)) return [rootBin];
  return ["bunx", runner];
}
