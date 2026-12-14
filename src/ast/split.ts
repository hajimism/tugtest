// Pair syntax in the same lexical context. Require an exact reconstruction of
// the parent function so an unsupported third change cannot disappear.
import { type Node, scriptAt, walk } from "./script.ts";
import { locateCode, type SymbolSpan } from "./source.ts";

function nodes(file: string, text: string, span: SymbolSpan) {
  const script = scriptAt(file, text, span);
  const result: Node[] = [];
  if (!script.error && !script.offset)
    walk(script.program, (node) => {
      if (node.start >= span.start && node.end <= span.end) result.push(node);
    });
  return result;
}

type Part = { code: string; replacement: string };
export function splitInverse(file: string, text: string, span: SymbolSpan, before: string): Part[] {
  const prior = text.slice(0, span.start) + before + text.slice(span.end);
  const current = nodes(file, text, span);
  const old = nodes(file, prior, { ...span, end: span.start + before.length });
  if (current.length !== old.length) return [];
  const parts: Part[] = [];
  let cursor = span.start,
    restored = "";
  for (const [i, n] of current.entries()) {
    const p = old[i];
    if (!p || n.type !== p.type) return [];
    const literal = n.type === "Literal" && !n.regex && !p.regex && n.value !== p.value;
    const operator =
      (n.type === "BinaryExpression" || n.type === "LogicalExpression") &&
      n.operator !== p.operator;
    if (!literal && !operator) continue;
    if (n.start < cursor) return [];
    const code = text.slice(n.start, n.end),
      replacement = prior.slice(p.start, p.end);
    if (operator) {
      for (const key of ["left", "right"]) {
        const a = n[key] as Node,
          b = p[key] as Node;
        if (text.slice(a.start, a.end) !== prior.slice(b.start, b.end)) return [];
      }
    }
    if (!locateCode(text, span, code).ok) return [];
    restored += text.slice(cursor, n.start) + replacement;
    cursor = n.end;
    parts.push({ code, replacement });
  }
  return parts.length > 1 && restored + text.slice(cursor, span.end) === before ? parts : [];
}
