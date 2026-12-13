// Pure seam candidate extraction and unique-snippet disambiguation for `tug find`.
import { generateBreaks } from "../../ast/breaks.ts";
import { locateCode, type SymbolSpan } from "../../ast/source.ts";
import { lineAt, lineTextAt, oneLine } from "../../core/text.ts";
import type { Break, BreakResult, Failure, Span } from "../../core/types.ts";

export type CandidateState = "detected" | "survived" | "unreached" | "undetermined";

export type Candidate = {
  line: number;
  code: string;
  site: Span;
  boundary: boolean;
  breaks: Break[];
};

export type CandidateResult = {
  line: number;
  code: string;
  /** Unique verbatim snippet inside the enclosing symbol (used by `--propose` when `code` repeats). */
  uniqueCode?: string;
  boundary: boolean;
  state: CandidateState;
  reachedBy: string[];
  note?: string;
  breaks: BreakResult[];
};

export type TargetResult = {
  in: string;
  /** Fix commits that touched the function (with --hotspots). */
  fixes?: number;
  candidates: CandidateResult[];
};

export type FindResult = {
  version: 1;
  commit?: string;
  dirty: boolean;
  ms: number;
  testFiles: number;
  testRuns: number;
  /** Test files that fail with nothing broken: they reach nothing and break nothing. */
  failingFiles: { file: string; failing: Failure[] }[];
  targets: TargetResult[];
};

export type Target = {
  file: string;
  symbol: string;
  fixes?: number;
  /** Optional line ranges (from --diff) to focus candidates on changed lines. */
  lines?: [number, number][];
};

const inRanges = (line: number, ranges: [number, number][] | undefined) =>
  ranges === undefined || ranges.some(([a, b]) => line >= a && line <= b);

/** The seam candidates in `symbol`: generated breaks (excluding arid logs), grouped by node. */
export function candidatesIn(
  file: string,
  text: string,
  symbol: SymbolSpan,
  opts: { lines?: [number, number][] } = {},
): Candidate[] {
  const by = new Map<string, Candidate>();
  for (const b of generateBreaks(file, text, symbol, { excludeArid: true })) {
    const line = lineAt(text, b.site.start);
    if (!inRanges(line, opts.lines)) continue;
    const key = `${b.site.start}:${b.site.end}`;
    let c = by.get(key);
    if (c === undefined) {
      c = { line, code: "", site: b.site, boundary: Boolean(b.boundary), breaks: [] };
      by.set(key, c);
    } else if (b.boundary) {
      c.boundary = true;
    }
    c.breaks.push(b);
  }
  const out = [...by.values()].sort(
    (a, b) => a.site.start - b.site.start || b.site.end - a.site.end,
  );
  for (const c of out) {
    const condition = c.breaks.some((b) => ["drop-term", "false", "true"].includes(b.kind));
    c.code = condition
      ? lineTextAt(text, c.site.start)
      : oneLine(text.slice(c.site.start, c.site.end));
  }
  return out;
}

/** Computes a verbatim snippet containing `site` that `locateCode` finds uniquely inside `symbol`. */
export function uniqueSnippet(
  text: string,
  symbol: SymbolSpan,
  site: Span,
  fallback: string,
): string {
  const exact = text.slice(site.start, site.end);
  if (locateCode(text, symbol, fallback).ok) return fallback;
  if (locateCode(text, symbol, exact).ok) return exact;
  let lo = site.start;
  let hi = site.end;
  for (let expand = 0; expand < 6; expand++) {
    const prevNl = text.lastIndexOf("\n", Math.max(symbol.start, lo - 1) - 1);
    lo = Math.max(symbol.start, prevNl < symbol.start ? symbol.start : prevNl + 1);
    const nextNl = text.indexOf("\n", hi);
    hi = Math.min(symbol.end, nextNl < 0 || nextNl > symbol.end ? symbol.end : nextNl);
    const slice = text.slice(lo, hi);
    if (locateCode(text, symbol, slice).ok) return slice;
    if (lo <= symbol.start && hi >= symbol.end) break;
    hi = Math.min(symbol.end, hi + 1);
  }
  return exact;
}
