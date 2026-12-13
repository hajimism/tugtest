// Target discovery from git history (`--hotspots`) and working tree diff (`--diff <ref>`).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findSymbol, parseSource, type SymbolSpan } from "../../ast/source.ts";
import { lineStarts } from "../../core/text.ts";
import { batchCatFiles, changedLines, gitOrThrow } from "../../infra/git.ts";
import { SOURCE_FILE_PATTERN, TEST_FILE_PATTERN } from "../../infra/test-discovery.ts";

const FIX = /^(fix|bugfix|hotfix)(\(.+\))?!?:/i;

type Hotspot = { file: string; symbol: string; fixes: number };
type DiffTarget = { file: string; symbol: string; lines: [number, number][] };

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
  const prefix = gitOrThrow(root, ["rev-parse", "--show-prefix"]).trim();
  const raw = gitOrThrow(root, [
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
      if (
        !SOURCE_FILE_PATTERN.test(file) ||
        TEST_FILE_PATTERN.test(file) ||
        file.split("/").includes("node_modules")
      )
        continue;
      const spec = `${sha}:${path}`;
      uniqueSpecs.add(spec);
      entries.push({ sha, file, spec, ranges });
    }
    if (entries.length > 0) commits.push({ sha, entries });
  }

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
  const prefix = gitOrThrow(root, ["rev-parse", "--show-prefix"]).trim();
  const diff = gitOrThrow(root, ["diff", "-U0", "--no-renames", "--no-color", ref]);
  const out: DiffTarget[] = [];
  const seen = new Set<string>();
  for (const [path, ranges] of changedLines(diff)) {
    if (!path.startsWith(prefix)) continue;
    const file = path.slice(prefix.length);
    if (
      !SOURCE_FILE_PATTERN.test(file) ||
      TEST_FILE_PATTERN.test(file) ||
      file.split("/").includes("node_modules")
    )
      continue;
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
