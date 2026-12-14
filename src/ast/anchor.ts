// Historical edits always denote one complete AST node. Keep literal contents,
// operators, directives, optional chains and identifier spelling significant.
import { type Node, scriptAt, walk } from "./script.ts";
import type { locateCode, SymbolSpan } from "./source.ts";

function shape(n: Node) {
  return JSON.stringify(n, (key, v) => {
    if ((key === "start" || key === "end") && typeof v === "number") return undefined;
    if (typeof v === "bigint") return { bigint: String(v) };
    return v;
  });
}

// Parse fragments in expression, statement, declarator and method contexts.
// A context is useful only if a single node covers the entire recorded span.
function shapes(file: string, code: string) {
  const result = new Map<string, Set<string>>();
  for (const [prefix, suffix] of [
    ["", ""],
    ["(", "\n)"],
    ["function f(){", "\n}"],
    ["const ", ";"],
    ["class C {", "\n}"],
    ["({", "\n})"],
  ] as const) {
    const text = prefix + code + suffix;
    const parsed = scriptAt(file, text, { start: 0, end: text.length });
    if (parsed.error) continue;
    walk(parsed.program, (n) => {
      if (
        n.type === "Program" ||
        n.start !== prefix.length ||
        n.end !== prefix.length + code.length
      )
        return;
      // A bare call parsed as a file also gets a statement wrapper.
      // Counting both would make a single call followed by a semicolon ambiguous.
      if (n.type === "ExpressionStatement" && !code.endsWith(";")) return;
      const values = result.get(n.type) ?? new Set<string>();
      values.add(shape(n));
      result.set(n.type, values);
    });
  }
  return result;
}

export function locateCaptured(
  file: string,
  text: string,
  symbol: SymbolSpan,
  code: string,
  prior?: string,
): ReturnType<typeof locateCode> & { replacement?: string } {
  const parsed = scriptAt(file, text, symbol);
  const expected = shapes(file, code);
  const hits = new Map<string, { start: number; end: number; replacement?: string }>();
  if (!parsed.error)
    walk(parsed.program, (n) => {
      if (
        n.start < symbol.start ||
        n.end > symbol.end ||
        n.type === "Program" ||
        n.type === "TemplateElement" ||
        n.type === "JSXText"
      )
        return;
      if (
        prior !== undefined &&
        code.includes("`") &&
        expected.has(n.type) &&
        text.slice(n.start, n.end) !== code
      ) {
        const replacement = transport(file, code, prior, text.slice(n.start, n.end));
        if (replacement !== undefined)
          hits.set(`${n.start}-${n.end}`, { start: n.start, end: n.end, replacement });
      }
      // Exact nodes also support syntax requiring the original lexical context.
      if (text.slice(n.start, n.end) === code || expected.get(n.type)?.has(shape(n))) {
        hits.set(`${n.start}-${n.end}`, { start: n.start, end: n.end });
      }
    });
  const [only] = hits.values();
  if (only && hits.size === 1) return { ok: true, ...only };
  return { ok: false, reason: hits.size ? "repeated" : "missing", count: hits.size };
}

// Transport a historical text hunk only inside the same template quasi.
// Keep every other byte of the current program, including new CSS rules.
function templates(file: string, source: string) {
  const parsed = scriptAt(file, source, { start: 0, end: source.length });
  if (parsed.error) return;
  const spans: Node[] = [];
  walk(parsed.program, (n) => {
    if (n.type === "TemplateElement") spans.push(n);
  });
  if (!spans.length) return;
  let skeleton = source;
  for (const n of spans.slice().reverse())
    skeleton = `${skeleton.slice(0, n.start)}@${skeleton.slice(n.end)}`;
  return { spans, skeleton };
}
function transport(file: string, fixed: string, prior: string, current: string) {
  const a = templates(file, fixed),
    b = templates(file, prior),
    c = templates(file, current);
  if (
    !a ||
    !b ||
    !c ||
    a.skeleton !== b.skeleton ||
    a.skeleton !== c.skeleton ||
    a.spans.length !== c.spans.length ||
    a.spans.length !== b.spans.length
  )
    return;
  let patched: string | undefined;
  for (const [i, part] of a.spans.entries()) {
    const old = b.spans[i],
      live = c.spans[i];
    if (!old || !live) return;
    const x = fixed.slice(part.start, part.end),
      y = prior.slice(old.start, old.end);
    if (x === y) continue;
    if (patched !== undefined) return;
    const left = x.split("\n"),
      right = y.split("\n");
    let start = 0,
      end = 0;
    const count = Math.min(left.length, right.length);
    while (start < count && left[start] === right[start]) start++;
    while (end < count - start && left.at(-1 - end) === right.at(-1 - end)) end++;
    if (!start || !end || !left[start - 1]?.trim() || !left[left.length - end]?.trim()) return;
    const block = (lines: string[]) => lines.slice(start - 1, lines.length - end + 1).join("\n");
    const needle = block(left);
    const value = current.slice(live.start, live.end);
    const at = value.indexOf(needle);
    if (at < 0 || value.lastIndexOf(needle) !== at) return;
    if (at && value[at - 1] !== "\n") return;
    if (at + needle.length < value.length && value[at + needle.length] !== "\n") return;
    const offset = live.start + at;
    patched = current.slice(0, offset) + block(right) + current.slice(offset + needle.length);
  }
  if (patched && templates(file, patched)?.skeleton === a.skeleton) return patched;
}
