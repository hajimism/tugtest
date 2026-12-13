// Seam breaks generated for TypeScript/JavaScript code.
//
// Targets wiring between parts ("seams") rather than arbitrary arithmetic mutations:
//   effect call statement        delete it                              delete-call
//   value-returning call         replace with undefined / pass-through  replace-call
//   assignment statement         delete it                              delete-assignment
//   object property / spread     delete the property                    delete-property
//   JSX attribute                delete the attribute                   delete-jsx-prop
//   return with value            return nothing (`return;`)             return-early
//   && || ?? chain               drop one term                          drop-term
//   condition                    force false / true                     false, true
//   declared call order          swap adjacent calls                    swap-order
import { type Edit, isNode, type Node, type Span, scriptAt, walk } from "./script.ts";
import { importedBindings } from "./symbols.ts";

export { applyEdit, validity } from "./script.ts";

export type BreakKind =
  | "delete-call"
  | "replace-call"
  | "delete-assignment"
  | "delete-property"
  | "delete-jsx-prop"
  | "return-early"
  | "drop-term"
  | "false"
  | "true"
  | "swap-order"
  | "ledger"
  // Hidden breaks (src/hidden.ts): applied by tug guard only.
  | "drop-arg"
  | "undefined-arg"
  | "negate"
  | "swap-op"
  | "flip-compare"
  | "undefined-value";

export type Break = {
  kind: BreakKind;
  edit: Edit;
  /** The node the break is about: the candidate `tug find` groups it under. */
  site: Span;
  /** Human-readable action phrase (e.g. "deleting it", "replacing with undefined"). */
  doing: string;
  /** True when the break sits on a module boundary (imported call, payload prop, JSX prop). */
  boundary?: boolean;
};

export type GenerateOptions = {
  /** Exclude arid logging/debug statements (true in `find`, false for explicit ledger seams). */
  excludeArid?: boolean;
};

const ORDER: BreakKind[] = [
  "delete-call",
  "replace-call",
  "delete-assignment",
  "delete-property",
  "delete-jsx-prop",
  "return-early",
  "drop-term",
  "false",
  "true",
  "swap-order",
];

const unwrap = (n: Node): Node =>
  n.type === "AwaitExpression" ||
  n.type === "ChainExpression" ||
  n.type === "ParenthesizedExpression"
    ? unwrap((n.argument ?? n.expression) as Node)
    : n;

const LOGICAL = new Set(["&&", "||", "??"]);
const CONDITIONAL = new Set([
  "IfStatement",
  "WhileStatement",
  "DoWhileStatement",
  "ForStatement",
  "ConditionalExpression",
]);

const ARID_OBJECTS = new Set(["console", "logger", "log", "debug"]);
const ARID_METHODS = new Set([
  "log",
  "debug",
  "info",
  "warn",
  "trace",
  "dir",
  "table",
  "time",
  "timeEnd",
  "group",
  "groupEnd",
]);

function rootIdentifier(n: Node | undefined): string | undefined {
  if (!n) return undefined;
  if (n.type === "Identifier") return n.name as string;
  if (n.type === "MemberExpression" && isNode(n.object)) return rootIdentifier(n.object);
  if (n.type === "ChainExpression" && isNode(n.expression)) return rootIdentifier(n.expression);
  return undefined;
}

function isAridCall(call: Node): boolean {
  const callee = isNode(call.callee) ? unwrap(call.callee) : undefined;
  if (callee?.type !== "MemberExpression") return false;
  const obj =
    isNode(callee.object) && callee.object.type === "Identifier"
      ? (callee.object.name as string)
      : undefined;
  const prop =
    isNode(callee.property) && callee.property.type === "Identifier"
      ? (callee.property.name as string)
      : undefined;
  if (!obj || !prop) return false;
  if (obj === "console" && ARID_METHODS.has(prop)) return true;
  return ARID_OBJECTS.has(obj) && (prop === "debug" || prop === "trace" || prop === "info");
}

function callName(call: Node): string | undefined {
  const callee = isNode(call.callee) ? unwrap(call.callee) : undefined;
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
      const e = unwrap(n.expression);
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

/** The seam breaks tug generates for the code at `loc` in `text`. */
export function generateBreaks(
  file: string,
  text: string,
  loc: Span,
  opts: GenerateOptions = {},
): Break[] {
  const s = scriptAt(file, text, loc);
  if (s.error !== undefined) return [];
  const imports = importedBindings(file, text);
  const lo = loc.start - s.offset;
  const hi = loc.end - s.offset;
  const inside = (n: Span) => lo <= n.start && n.end <= hi;
  const isImported = (call: Node) => {
    const root = isNode(call.callee) ? rootIdentifier(unwrap(call.callee)) : undefined;
    return root !== undefined && imports.has(root);
  };

  const out: {
    kind: BreakKind;
    start: number;
    end: number;
    text: string;
    site: Span;
    doing: string;
    boundary?: boolean;
  }[] = [];
  const add = (
    kind: BreakKind,
    n: Span,
    replacement: string,
    doing: string,
    site: Span = n,
    boundary?: boolean,
  ) =>
    out.push({
      kind,
      start: n.start,
      end: n.end,
      text: replacement,
      site,
      doing,
      ...(boundary ? { boundary: true } : {}),
    });

  walk(s.program, (n, parent) => {
    if (inside(n)) {
      if (n.type === "ExpressionStatement" && isNode(n.expression)) {
        const e = unwrap(n.expression);
        if (e.type === "CallExpression" || e.type === "NewExpression") {
          if (opts.excludeArid && isAridCall(e)) return;
          add("delete-call", n, "", "deleting it", n, isImported(e));
        }
        if (e.type === "AssignmentExpression") add("delete-assignment", n, "", "deleting it");
      }

      // Dataflow seam: a value-returning call assigned to a variable (`const x = parse(raw)`).
      if (n.type === "VariableDeclarator" && isNode(n.init)) {
        const init = n.init;
        const inner = unwrap(init);
        if (inner.type === "CallExpression") {
          if (opts.excludeArid && isAridCall(inner)) return;
          const args = Array.isArray(inner.arguments) ? (inner.arguments as Node[]) : [];
          const boundary = isImported(inner);
          const first = args[0];
          if (args.length === 1 && first && first.type !== "SpreadElement") {
            const passThrough = s.text.slice(first.start, first.end);
            add(
              "replace-call",
              init,
              passThrough,
              `bypassing call with "${passThrough}"`,
              n,
              boundary,
            );
          } else if (boundary) {
            add("replace-call", init, "undefined", "replacing call with undefined", n, true);
          }
        }
      }

      if (
        (n.type === "Property" || n.type === "SpreadElement") &&
        parent?.type === "ObjectExpression"
      ) {
        const comma = /^\s*,/.exec(s.text.slice(n.end));
        add(
          "delete-property",
          { start: n.start, end: n.end + (comma?.[0].length ?? 0) },
          "",
          "deleting it",
          n,
          true,
        );
      }

      if (n.type === "JSXAttribute" && parent?.type === "JSXOpeningElement") {
        const lead = /\s+$/.exec(s.text.slice(0, n.start));
        add(
          "delete-jsx-prop",
          { start: n.start - (lead?.[0].length ?? 0), end: n.end },
          "",
          "removing JSX prop",
          n,
          true,
        );
      }

      if (n.type === "ReturnStatement" && n.argument != null)
        add("return-early", n, "return;", "returning early");

      if (
        n.type === "LogicalExpression" &&
        LOGICAL.has(n.operator as string) &&
        !(parent?.type === "LogicalExpression" && parent.operator === n.operator)
      ) {
        const terms: Node[] = [];
        const flat = (x: Node) => {
          if (x.type === "LogicalExpression" && x.operator === n.operator) {
            flat(x.left as Node);
            flat(x.right as Node);
          } else terms.push(x);
        };
        flat(n);
        const src = (x: Node) => s.text.slice(x.start, x.end);
        for (const [i, t] of terms.entries())
          add(
            "drop-term",
            n,
            terms
              .filter((x) => x !== t)
              .map(src)
              .join(` ${n.operator} `),
            i === 0 ? `dropping "${src(t)} ${n.operator}"` : `dropping "${n.operator} ${src(t)}"`,
          );
      }
    }
    if (CONDITIONAL.has(n.type) && isNode(n.test) && inside(n.test)) {
      add("false", n.test, "false", "forcing false");
      add("true", n.test, "true", "forcing true");
    }
  });

  const seen = new Set<string>();
  return out
    .map((b, i) => ({ b, i }))
    .sort((x, y) => ORDER.indexOf(x.b.kind) - ORDER.indexOf(y.b.kind) || x.i - y.i)
    .map(({ b }) => ({
      kind: b.kind,
      edit: { start: b.start + s.offset, end: b.end + s.offset, text: b.text },
      site: { start: b.site.start + s.offset, end: b.site.end + s.offset },
      doing: b.doing,
      ...(b.boundary ? { boundary: true } : {}),
    }))
    .filter(({ edit }) => {
      const key = `${edit.start}:${edit.end}:${edit.text}`;
      if (seen.has(key) || text.slice(edit.start, edit.end) === edit.text) return false;
      seen.add(key);
      return true;
    });
}

/** A hand-written break: it replaces the seam's code. */
export const ledgerBreak = (loc: Span, replacement: string): Break => ({
  kind: "ledger",
  edit: { start: loc.start, end: loc.end, text: replacement },
  site: loc,
  doing: `replacing with "${replacement.replace(/\s+/g, " ").trim()}"`,
});
