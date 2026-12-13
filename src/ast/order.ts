// Locating and swapping adjacent calls for `order: [firstCall, secondCall, ...]` seams.
import type { Break, Span } from "../core/types.ts";
import { isNode, type Node, scriptAt, unwrapExpr, walk } from "./script.ts";

function callName(call: Node): string | undefined {
  const callee = isNode(call.callee) ? unwrapExpr(call.callee) : undefined;
  if (!callee) return undefined;
  if (callee.type === "Identifier") return callee.name as string;
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    isNode(callee.property) &&
    callee.property.type === "Identifier"
  ) {
    return callee.property.name as string;
  }
  return undefined;
}

/** Locates statements matching `order` in sequence inside `symbolLoc`. */
export function locateOrder(
  file: string,
  text: string,
  symbolLoc: Span,
  order: string[],
): { ok: true; spans: Span[] } | { ok: false; missing: string } {
  const s = scriptAt(file, text, symbolLoc);
  if (s.error !== undefined) return { ok: false, missing: order[0] ?? "" };
  const lo = symbolLoc.start - s.offset;
  const hi = symbolLoc.end - s.offset;
  const calls: { name: string; full: string; span: Span }[] = [];
  walk(s.program, (n) => {
    if (n.start < lo || n.end > hi) return;
    if (n.type === "ExpressionStatement" && isNode(n.expression)) {
      const e = unwrapExpr(n.expression);
      if (e.type === "CallExpression") {
        const name = callName(e);
        const full = isNode(e.callee) ? s.text.slice(e.callee.start, e.callee.end) : "";
        if (name)
          calls.push({ name, full, span: { start: n.start + s.offset, end: n.end + s.offset } });
      }
    }
  });
  const spans: Span[] = [];
  let cursor = 0;
  for (const want of order) {
    let found = -1;
    for (let i = cursor; i < calls.length; i++) {
      const c = calls[i];
      if (c && (c.name === want || c.full === want || c.full.endsWith(`.${want}`))) {
        found = i;
        break;
      }
    }
    if (found < 0) return { ok: false, missing: want };
    spans.push((calls[found] as (typeof calls)[number]).span);
    cursor = found + 1;
  }
  return { ok: true, spans };
}

/** Generates adjacent swap breaks for a declared `order: [a, b, ...]`. */
export function generateOrderBreaks(
  file: string,
  text: string,
  symbolLoc: Span,
  order: string[],
): Break[] {
  const loc = locateOrder(file, text, symbolLoc, order);
  if (!loc.ok || loc.spans.length < 2) return [];
  const out: Break[] = [];
  for (let i = 0; i < loc.spans.length - 1; i++) {
    const a = loc.spans[i] as Span;
    const b = loc.spans[i + 1] as Span;
    if (a.end > b.start) continue;
    const aText = text.slice(a.start, a.end);
    const mid = text.slice(a.end, b.start);
    const bText = text.slice(b.start, b.end);
    out.push({
      kind: "swap-order",
      edit: { start: a.start, end: b.end, text: `${bText}${mid}${aText}` },
      site: { start: a.start, end: b.end },
      doing: `swapping ${order[i]} and ${order[i + 1]}`,
      boundary: true,
    });
  }
  return out;
}
