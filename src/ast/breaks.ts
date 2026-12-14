// Seam breaks generated for TypeScript/JavaScript code (pure AST transformation).
import { oneLine } from "../core/text.ts";
import type { Break, BreakKind, Span } from "../core/types.ts";
import { isNode, type Node, scriptAt, unwrapExpr, walk } from "./script.ts";
import { importedBindings } from "./source.ts";

export type { Break } from "../core/types.ts";
export { generateOrderBreaks } from "./order.ts";
export { applyEdit, validity } from "./script.ts";

type GenerateOptions = {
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
  const callee = isNode(call.callee) ? unwrapExpr(call.callee) : undefined;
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

type RawBreak = {
  kind: BreakKind;
  start: number;
  end: number;
  text: string;
  site: Span;
  doing: string;
  boundary?: boolean;
};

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
    const root = isNode(call.callee) ? rootIdentifier(unwrapExpr(call.callee)) : undefined;
    return root !== undefined && imports.has(root);
  };

  const out: RawBreak[] = [];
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
        const e = unwrapExpr(n.expression);
        if (e.type === "CallExpression" || e.type === "NewExpression") {
          if (opts.excludeArid && isAridCall(e)) return;
          add("delete-call", n, "", "deleting it", n, isImported(e));
        }
        if (e.type === "AssignmentExpression") add("delete-assignment", n, "", "deleting it");
      }

      // A single-input transformation feeds a member access, e.g. clean(raw).split(",").
      if (
        n.type === "CallExpression" &&
        parent?.type === "MemberExpression" &&
        parent.object === n &&
        !n.optional &&
        Array.isArray(n.arguments) &&
        n.arguments.length === 1 &&
        isNode(n.arguments[0]) &&
        n.arguments[0].type !== "SpreadElement" &&
        !(opts.excludeArid && isAridCall(n))
      ) {
        const arg = n.arguments[0];
        const input = s.text.slice(arg.start, arg.end);
        add(
          "replace-call",
          n,
          `(${input})`,
          `bypassing ${oneLine(s.text.slice(n.start, (n.callee as Node).end))}`,
          n,
          isImported(n),
        );
      }

      // Dataflow seam: a value-returning call assigned to a variable (`const x = parse(raw)`).
      if (n.type === "VariableDeclarator" && isNode(n.init)) {
        const init = n.init;
        const inner = unwrapExpr(init);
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
  doing: `replacing with "${oneLine(replacement)}"`,
});
