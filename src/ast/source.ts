// Pure symbol and code-location parsing via oxc-parser (zero filesystem I/O).
import { parseSync } from "oxc-parser";

export type SymbolSpan = {
  path: string;
  start: number;
  end: number;
  /** Whether the symbol is a function: declared as one, or a name whose value is one. */
  fn: boolean;
};

type Parsed = {
  file: string;
  /** The first syntax error, if the file does not parse. */
  error?: string;
  symbols: SymbolSpan[];
};

type Found =
  | { ok: true; symbol: SymbolSpan }
  | { ok: false; reason: "missing" | "ambiguous" | "unparsable"; candidates: string[] };

type Located =
  | { ok: true; start: number; end: number }
  | { ok: false; reason: "missing" | "repeated"; count: number };

type AstNode = { type: string; start: number; end: number; [key: string]: unknown };

const isAstNode = (v: unknown): v is AstNode =>
  typeof v === "object" && v !== null && typeof (v as AstNode).type === "string";

function keyName(key: unknown, computed: unknown): string | undefined {
  if (computed || !isAstNode(key)) return undefined;
  if (key.type === "Identifier" || key.type === "PrivateIdentifier") return key.name as string;
  if (key.type === "Literal" && typeof key.value === "string") return key.value;
  return undefined;
}

/** The name a node gives the code inside it, if it gives one. */
function nameOf(n: AstNode): string | undefined {
  switch (n.type) {
    case "FunctionDeclaration":
    case "ClassDeclaration":
    case "TSEnumDeclaration":
      return isAstNode(n.id) ? (n.id.name as string) : undefined;
    case "VariableDeclarator":
      return isAstNode(n.id) && n.id.type === "Identifier" ? (n.id.name as string) : undefined;
    case "MethodDefinition":
    case "PropertyDefinition":
    case "Property":
      return keyName(n.key, n.computed);
    default:
      return undefined;
  }
}

const FUNCTIONS = new Set(["FunctionExpression", "ArrowFunctionExpression", "FunctionDeclaration"]);

function isFunction(n: AstNode): boolean {
  if (n.type === "FunctionDeclaration" || n.type === "MethodDefinition") return true;
  const value = n.type === "VariableDeclarator" ? n.init : n.value;
  return isAstNode(value) && FUNCTIONS.has(value.type);
}

export function loaderFor(file: string): "ts" | "tsx" | "js" | "jsx" {
  if (file.endsWith(".tsx")) return "tsx";
  if (file.endsWith(".jsx")) return "jsx";
  if (/\.[mc]?js$/.test(file)) return "js";
  return "ts";
}

/** The first syntax error in `text`, read as the file `file` would be. */
export function syntaxError(file: string, text: string): string | undefined {
  const r = parseSync(file, text, { lang: loaderFor(file) });
  const e = r.errors.find((x) => x.severity === "Error");
  return e?.message;
}

/** Top-level local identifiers imported from other modules (used to prioritize module-boundary seams). */
export function importedBindings(file: string, text: string): Set<string> {
  const r = parseSync(file, text, { lang: loaderFor(file) });
  const out = new Set<string>();
  const body = (r.program as unknown as { body?: unknown[] }).body ?? [];
  for (const stmt of body) {
    if (!isAstNode(stmt) || stmt.type !== "ImportDeclaration") continue;
    if (stmt.importKind === "type") continue;
    for (const spec of (stmt.specifiers as unknown[]) ?? []) {
      if (!isAstNode(spec) || spec.importKind === "type") continue;
      if (isAstNode(spec.local) && typeof spec.local.name === "string") out.add(spec.local.name);
    }
  }
  return out;
}

export function parseSource(file: string, text: string): Parsed {
  const r = parseSync(file, text, { lang: loaderFor(file) });
  const err = r.errors.find((x) => x.severity === "Error");
  if (err) return { file, error: err.message, symbols: [] };
  const symbols: SymbolSpan[] = [];
  const walk = (v: unknown, outer: string[]) => {
    if (Array.isArray(v)) {
      for (const x of v) walk(x, outer);
      return;
    }
    if (!isAstNode(v)) return;
    const name = nameOf(v);
    const chain = name === undefined ? outer : [...outer, name];
    if (name !== undefined)
      symbols.push({ path: chain.join("."), start: v.start, end: v.end, fn: isFunction(v) });
    for (const [k, child] of Object.entries(v)) {
      if (k === "type" || k === "start" || k === "end") continue;
      if (typeof child === "object" && child !== null) walk(child, chain);
    }
  };
  walk(r.program, []);
  return { file, symbols };
}

export function findSymbol(parsed: Parsed, path: string): Found {
  if (parsed.error !== undefined) return { ok: false, reason: "unparsable", candidates: [] };
  const want = path.split(".");
  const hits = parsed.symbols.filter((s) => {
    const have = s.path.split(".");
    return (
      want.length <= have.length && want.every((w, i) => have[have.length - want.length + i] === w)
    );
  });
  if (hits.length === 1) return { ok: true, symbol: hits[0] as SymbolSpan };
  if (hits.length > 1)
    return { ok: false, reason: "ambiguous", candidates: hits.map((s) => s.path) };
  return {
    ok: false,
    reason: "missing",
    candidates: [...new Set(parsed.symbols.map((s) => s.path))],
  };
}

/** `code` inside the symbol: it must be there exactly once. Offsets are into the whole file. */
export function locateCode(text: string, symbol: SymbolSpan, code: string): Located {
  const body = text.slice(symbol.start, symbol.end);
  const first = body.indexOf(code);
  if (first < 0 || code === "") return { ok: false, reason: "missing", count: 0 };
  let count = 0;
  for (let i = first; i >= 0; i = body.indexOf(code, i + 1)) count++;
  if (count > 1) return { ok: false, reason: "repeated", count };
  return { ok: true, start: symbol.start + first, end: symbol.start + first + code.length };
}
