// Probes: non-destructive instrumentation placed at a seam to measure whether a test reaches it.
//
// A probe is one self-contained expression with no backtick, no `${`, and no backslash, so it can
// sit inside browser code stored as a template string. It tries the file sink first (reliable in
// Node/Bun processes and spawned CLIs without touching `globalThis.fetch`, which tests may mock)
// and falls back to the local HTTP sink when no builtin `node:fs` is available (real browsers).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type Edit, isNode, type Node, type Span, scriptAt } from "./script.ts";

export type SinkTarget = { file: string; url: string };

const FORBIDDEN = /[`\\]|\$\{/;

export function probeExpression(id: number, target: SinkTarget): string {
  // Normalize Windows backslashes so the sink path stays safe inside template literals.
  const normFile = target.file.replaceAll("\\", "/");
  const file = JSON.stringify(normFile);
  const url = JSON.stringify(`${target.url}/${id}`);
  const flag = `globalThis.__tug_probe_${id}`;
  // process.getBuiltinModule keeps node:fs out of bundlers and is absent in browsers.
  // Skip fetch when the file sink succeeded so mocked `globalThis.fetch` tests are never disturbed.
  const p =
    `(${flag} || (${flag} = 1, (() => { ` +
    "let ok = 0; " +
    `try { const fs = globalThis.process?.getBuiltinModule?.("node:fs"); if (fs) { fs.appendFileSync(${file}, "${id} "); ok = 1; } } catch {} ` +
    `if (!ok) { try { globalThis.fetch?.(${url}, { mode: "no-cors", keepalive: true })?.catch?.(() => {}); } catch {} } ` +
    "})()))";
  if (FORBIDDEN.test(p))
    throw new Error(`probe cannot embed forbidden characters (${target.file}, ${target.url})`);
  return p;
}

export function readHits(file: string): Set<number> {
  if (!existsSync(file)) return new Set();
  return new Set(readFileSync(file, "utf8").split(/\s+/).filter(Boolean).map(Number));
}

export function clearHits(file: string): void {
  writeFileSync(file, "");
}

export function startHttpSink(host = "127.0.0.1"): {
  url: string;
  hits: Set<number>;
  stop: () => void;
} {
  const hits = new Set<number>();
  const server = Bun.serve({
    hostname: host,
    port: 0,
    fetch(req) {
      const id = Number(new URL(req.url).pathname.split("/").pop());
      if (Number.isInteger(id)) hits.add(id);
      return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*" } });
    },
  });
  return { url: `http://${host}:${server.port}/p`, hits, stop: () => server.stop(true) };
}

const EXPRESSIONS = new Set([
  "CallExpression",
  "NewExpression",
  "MemberExpression",
  "Identifier",
  "Literal",
  "TemplateLiteral",
  "ArrayExpression",
  "ObjectExpression",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ClassExpression",
  "BinaryExpression",
  "LogicalExpression",
  "UnaryExpression",
  "UpdateExpression",
  "AssignmentExpression",
  "ConditionalExpression",
  "AwaitExpression",
  "YieldExpression",
  "SequenceExpression",
  "ParenthesizedExpression",
  "ChainExpression",
  "TaggedTemplateExpression",
  "ThisExpression",
  "ImportExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "JSXElement",
  "JSXFragment",
]);

/** Slots where `(probe, x)` in place of `x` would not parse or would change what the code does. */
function unsafeSlot(parent: Node | undefined, key: string, n: Node): boolean {
  if (parent === undefined) return true;
  const t = parent.type;
  if (t.endsWith("Pattern") || t === "VariableDeclarator" || t === "TemplateLiteral")
    return key !== "init";
  if ((t === "CallExpression" || t === "TaggedTemplateExpression") && key !== "arguments")
    return true;
  if (t === "AssignmentExpression" && key === "left") return true;
  if (t === "UpdateExpression" || (t === "UnaryExpression" && parent.operator === "delete"))
    return true;
  if (t === "MemberExpression" && key === "property") return true;
  if (t === "ChainExpression") return true;
  if ((t === "Property" || t.endsWith("Definition")) && key === "key") return true;
  if (t === "Property" && key === "value" && (parent.method === true || parent.kind !== "init"))
    return true;
  if (t.endsWith("MethodDefinition") && key === "value") return true;
  if (t.startsWith("JSX") && (key === "children" || key === "name" || key === "attributes"))
    return true;
  if (t === "JSXAttribute" && key === "value" && n.type === "Literal") return true;
  if (t.startsWith("Function") || t === "ArrowFunctionExpression")
    return key === "params" || key === "id";
  if (t.startsWith("Class")) return key === "id" || key === "superClass";
  if (t.startsWith("Import") || t.startsWith("Export") || t.startsWith("TS"))
    return !t.endsWith("Expression");
  if (t === "LabeledStatement" || t === "BreakStatement" || t === "ContinueStatement") return true;
  if (t === "ExpressionStatement" && typeof parent.directive === "string") return true;
  return n.type === "Identifier" && (t.startsWith("JSX") || t === "MetaProperty");
}

const isStatementList = (parent: Node | undefined, n: Node) =>
  parent !== undefined &&
  ((Array.isArray(parent.body) && (parent.body as unknown[]).includes(n)) ||
    (Array.isArray(parent.consequent) && (parent.consequent as unknown[]).includes(n)));

type Placement = { open: Edit; close?: Edit; span: Span };

/** Where the probe for the code at `loc` goes: around an expression, or before a statement. */
function placement(file: string, text: string, loc: Span, probe: string): Placement | string {
  const s = scriptAt(file, text, loc);
  if (s.error !== undefined) return `does not parse: ${s.error}`;
  const lo = loc.start - s.offset;
  const hi = loc.end - s.offset;
  let expr: Node | undefined;
  let shorthand: string | undefined;
  let stmt: Node | undefined;
  const go = (v: unknown, parent: Node | undefined, key: string) => {
    if (Array.isArray(v)) {
      for (const x of v) go(x, parent, key);
      return;
    }
    if (!isNode(v) || v.end <= lo || v.start >= hi) return;
    const inside = lo <= v.start && v.end <= hi;
    if (inside && expr === undefined && EXPRESSIONS.has(v.type) && !unsafeSlot(parent, key, v)) {
      expr = v;
      if (parent?.type === "Property" && parent.shorthand === true)
        shorthand = s.text.slice(v.start, v.end);
      return;
    }
    if (inside && stmt === undefined && v.type.endsWith("Statement") && isStatementList(parent, v))
      stmt = v;
    for (const [k, child] of Object.entries(v))
      if (
        k !== "type" &&
        k !== "start" &&
        k !== "end" &&
        typeof child === "object" &&
        child !== null
      )
        go(child, v, k);
  };
  go(s.program, undefined, "");
  const at = (p: number) => p + s.offset;
  if (expr !== undefined)
    return {
      open: {
        start: at(expr.start),
        end: at(expr.start),
        text: `${shorthand === undefined ? "" : `${shorthand}: `}(${probe}, `,
      },
      close: { start: at(expr.end), end: at(expr.end), text: ")" },
      span: { start: at(expr.start), end: at(expr.end) },
    };
  if (stmt !== undefined)
    return {
      open: { start: at(stmt.start), end: at(stmt.start), text: `${probe};` },
      span: { start: at(stmt.start), end: at(stmt.end) },
    };
  return "no safe expression or statement inside seam code to place a probe";
}

export type Probe = { id: number; loc: Span };

/** `text` with every probe in place, checked to still parse. */
export function placeProbes(
  file: string,
  text: string,
  probes: Probe[],
  target: SinkTarget,
): { ok: true; text: string } | { ok: false; id: number; error: string } {
  type Insert = { pos: number; text: string; closing: boolean; span: Span; id: number };
  const inserts: Insert[] = [];
  for (const p of probes) {
    const pl = placement(file, text, p.loc, probeExpression(p.id, target));
    if (typeof pl === "string") return { ok: false, id: p.id, error: pl };
    inserts.push({
      pos: pl.open.start,
      text: pl.open.text,
      closing: false,
      span: pl.span,
      id: p.id,
    });
    if (pl.close)
      inserts.push({
        pos: pl.close.start,
        text: pl.close.text,
        closing: true,
        span: pl.span,
        id: p.id,
      });
  }
  inserts.sort(
    (a, b) =>
      a.pos - b.pos ||
      Number(b.closing) - Number(a.closing) ||
      (a.closing ? b.span.start - a.span.start : b.span.end - a.span.end) ||
      a.id - b.id,
  );
  let out = "";
  let from = 0;
  const openedAt = new Map<number, number>();
  for (const i of inserts) {
    out += text.slice(from, i.pos);
    if (!i.closing) openedAt.set(i.id, out.length);
    out += i.text;
    from = i.pos;
  }
  out += text.slice(from);
  const bad = brokenProbe(file, text, out, probes, openedAt);
  if (bad === undefined) return { ok: true, text: out };
  if (probes.length > 1)
    for (const p of probes) {
      const alone = placeProbes(file, text, [p], target);
      if (!alone.ok) return alone;
    }
  return bad;
}

function brokenProbe(
  file: string,
  text: string,
  out: string,
  probes: Probe[],
  openedAt: Map<number, number>,
): { ok: false; id: number; error: string } | undefined {
  for (const p of probes) {
    const was = scriptAt(file, text, p.loc);
    const at = (openedAt.get(p.id) ?? 0) + 1;
    const now = scriptAt(file, out, { start: at, end: at });
    if (now.error !== undefined)
      return { ok: false, id: p.id, error: `probe breaks syntax: ${now.error}` };
    if (was.template !== undefined && now.template === undefined)
      return {
        ok: false,
        id: p.id,
        error: "probe breaks syntax inside template literal script",
      };
  }
  return undefined;
}
