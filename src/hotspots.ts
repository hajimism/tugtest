// Target discovery from git history:
//   - hotspots(root, { since }): functions most frequently touched by fix commits
//   - diffTargets(root, ref): functions touched in `git diff <ref>` (for `tug find --diff <ref>`)
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findSymbol, parseSource, type SymbolSpan } from "./symbols.ts";

export const FIX = /^(fix|bugfix|hotfix)(\(.+\))?!?:/i;
const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const TEST = /(\.|_)(test|spec)\.[^/]+$/;

export type Hotspot = { file: string; symbol: string; fixes: number };
export type DiffTarget = { file: string; symbol: string; lines: [number, number][] };

function git(root: string, args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString();
}

/** Reads many `<sha>:<path>` blobs in a single `git cat-file --batch` invocation. */
function batchCatFiles(root: string, specs: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (specs.length === 0) return out;
  const input = `${specs.join("\n")}\n`;
  const r = Bun.spawnSync(["git", "cat-file", "--batch"], {
    cwd: root,
    stdin: Buffer.from(input, "utf8"),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (r.exitCode !== 0) return out;
  const buf = Buffer.from(r.stdout);
  let pos = 0;
  for (const spec of specs) {
    if (pos >= buf.length) break;
    const nl = buf.indexOf(0x0a, pos);
    if (nl < 0) break;
    const header = buf.subarray(pos, nl).toString("utf8");
    pos = nl + 1;
    if (header.endsWith(" missing")) continue;
    const parts = header.split(" ");
    const size = Number(parts[parts.length - 1]);
    if (!Number.isFinite(size) || size < 0) break;
    if (parts[1] === "blob") {
      out.set(spec, buf.subarray(pos, pos + size).toString("utf8"));
    }
    pos += size + 1; // payload + trailing LF
  }
  return out;
}

/** The new-side line ranges each file's hunks touch, from a `git show -U0` or `git diff -U0`. */
export function changedLines(diff: string): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>();
  let file: string | undefined;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line === "+++ /dev/null" ? undefined : line.slice(6);
      continue;
    }
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (m && file !== undefined) {
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      const ranges = out.get(file) ?? [];
      ranges.push([Math.max(1, start), Math.max(1, start + count - 1)]);
      out.set(file, ranges);
    }
  }
  return out;
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return starts;
}

/** The innermost function around each changed line. */
function functionsTouched(file: string, text: string, ranges: [number, number][]): Set<string> {
  const parsed = parseSource(file, text);
  const fns = parsed.symbols.filter((s) => s.fn);
  const starts = lineStarts(text);
  const out = new Set<string>();
  for (const [a, b] of ranges)
    for (let line = a; line <= b; line++) {
      const from = starts[line - 1];
      if (from === undefined) continue;
      const to = (starts[line] ?? text.length + 1) - 1;
      const around = fns
        .filter((s: SymbolSpan) => s.start <= to && from < s.end)
        .sort((x, y) => x.end - x.start - (y.end - y.start))[0];
      if (around) out.add(around.path);
    }
  return out;
}

const COMMIT_MARKER = "\x1eTUG_COMMIT:";

export function hotspots(root: string, opts: { since: string }): Hotspot[] {
  const prefix = git(root, ["rev-parse", "--show-prefix"]).trim();
  // One git log call fetches all matching fix commits and their -U0 hunks together.
  const raw = git(root, [
    "log",
    "--no-merges",
    `--since=${opts.since}`,
    "--grep=^(fix|bugfix|hotfix)",
    "--extended-regexp",
    "--regexp-ignore-case",
    "-U0",
    "--no-renames",
    "--no-color",
    "--format=%x1eTUG_COMMIT:%H%x00%s",
  ]);

  type ChangeEntry = { sha: string; file: string; spec: string; ranges: [number, number][] };
  const commits: { sha: string; entries: ChangeEntry[] }[] = [];
  const uniqueSpecs = new Set<string>();

  for (const chunk of raw.split(COMMIT_MARKER)) {
    if (!chunk) continue;
    const nl = chunk.indexOf("\n");
    const head = nl < 0 ? chunk : chunk.slice(0, nl);
    const diff = nl < 0 ? "" : chunk.slice(nl + 1);
    const sep = head.indexOf("\0");
    if (sep < 0) continue;
    const sha = head.slice(0, sep);
    const subject = head.slice(sep + 1);
    if (!FIX.test(subject)) continue;

    const entries: ChangeEntry[] = [];
    for (const [path, ranges] of changedLines(diff)) {
      if (!path.startsWith(prefix)) continue;
      const file = path.slice(prefix.length);
      if (!SOURCE.test(file) || TEST.test(file) || file.split("/").includes("node_modules"))
        continue;
      const spec = `${sha}:${path}`;
      uniqueSpecs.add(spec);
      entries.push({ sha, file, spec, ranges });
    }
    if (entries.length > 0) commits.push({ sha, entries });
  }

  // One git cat-file --batch call loads every touched historical file snapshot.
  const blobs = batchCatFiles(root, [...uniqueSpecs]);

  const counts = new Map<string, number>();
  for (const c of commits) {
    const touched = new Set<string>();
    for (const e of c.entries) {
      const text = blobs.get(e.spec);
      if (text === undefined) continue;
      for (const fn of functionsTouched(e.file, text, e.ranges)) touched.add(`${e.file}#${fn}`);
    }
    for (const t of touched) counts.set(t, (counts.get(t) ?? 0) + 1);
  }

  // Cache parsed current files so multiple functions in the same file only parse once.
  const parsedCache = new Map<string, ReturnType<typeof parseSource> | null>();
  const out: Hotspot[] = [];
  for (const [key, fixes] of counts) {
    const at = key.indexOf("#");
    const file = key.slice(0, at);
    const symbol = key.slice(at + 1);
    let parsed = parsedCache.get(file);
    if (parsed === undefined) {
      try {
        parsed = parseSource(file, readFileSync(join(root, file), "utf8"));
      } catch {
        parsed = null;
      }
      parsedCache.set(file, parsed);
    }
    if (parsed === null) continue;
    const s = findSymbol(parsed, symbol);
    if (s.ok && s.symbol.path === symbol && s.symbol.fn) out.push({ file, symbol, fixes });
  }
  return out.sort(
    (a, b) => b.fixes - a.fixes || `${a.file}#${a.symbol}`.localeCompare(`${b.file}#${b.symbol}`),
  );
}

/** Functions touched in the working tree relative to `<ref>` (committed + uncommitted). */
export function diffTargets(root: string, ref: string): DiffTarget[] {
  const prefix = git(root, ["rev-parse", "--show-prefix"]).trim();
  const diff = git(root, ["diff", "-U0", "--no-renames", "--no-color", ref]);
  const out: DiffTarget[] = [];
  const seen = new Set<string>();
  for (const [path, ranges] of changedLines(diff)) {
    if (!path.startsWith(prefix)) continue;
    const file = path.slice(prefix.length);
    if (!SOURCE.test(file) || TEST.test(file) || file.split("/").includes("node_modules")) continue;
    const abs = join(root, file);
    if (!existsSync(abs)) continue;
    const text = readFileSync(abs, "utf8");
    for (const symbol of functionsTouched(file, text, ranges)) {
      const key = `${file}#${symbol}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ file, symbol, lines: ranges });
    }
  }
  return out.sort((a, b) => `${a.file}#${a.symbol}`.localeCompare(`${b.file}#${b.symbol}`));
}
