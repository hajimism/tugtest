import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, normalize, relative, resolve } from "node:path";
import { parseSync } from "oxc-parser";

const ROOT = resolve(import.meta.dir, "..");
const SRC = join(ROOT, "src");
const MAX_LINES = 350;

type Layer = "core" | "infra" | "ast" | "runtime" | "ledger" | "engine" | "commands" | "cli";

const ALLOWED_DEPS: Record<Layer, readonly Layer[]> = {
  core: [],
  infra: ["core"],
  ast: ["core"],
  runtime: ["core", "infra", "ast"],
  ledger: ["core", "infra", "ast"],
  engine: ["core", "infra", "ast", "runtime", "ledger"],
  commands: ["core", "infra", "ast", "runtime", "ledger", "engine"],
  cli: ["core", "infra", "ast", "runtime", "ledger", "engine", "commands"],
};

const PURE_PREFIXES = [
  "core/",
  "ast/",
  "runtime/report.ts",
  "runtime/judge.ts",
  "commands/guard/ratchet.ts",
  "commands/audit/analyze.ts",
  "commands/audit/rules.ts",
  "commands/find/candidates.ts",
];

const FORBIDDEN_PURE_IMPORTS = new Set([
  "node:fs",
  "fs",
  "node:child_process",
  "child_process",
  "node:os",
  "os",
]);

function srcFiles(): string[] {
  const glob = new Bun.Glob("**/*.ts");
  return [...glob.scanSync({ cwd: SRC })].map((f) => f.replaceAll("\\", "/")).sort();
}

function layerOf(relPath: string): Layer | null {
  if (relPath === "cli.ts") return "cli";
  const top = relPath.split("/")[0] as Layer;
  return top in ALLOWED_DEPS && top !== "cli" ? top : null;
}

function commandGroupOf(relPath: string): string | null {
  if (!relPath.startsWith("commands/")) return null;
  return relPath.split("/")[1] ?? null;
}

function extractSpecifiers(relPath: string, text: string): string[] {
  const parsed = parseSync(relPath, text, { lang: "ts" });
  const specs: string[] = [];
  const body = (parsed.program as unknown as { body?: Record<string, unknown>[] }).body ?? [];
  for (const stmt of body) {
    const t = stmt.type;
    if (
      t === "ImportDeclaration" ||
      t === "ExportNamedDeclaration" ||
      t === "ExportAllDeclaration"
    ) {
      const source = stmt.source as { value?: unknown } | null | undefined;
      if (source && typeof source.value === "string") specs.push(source.value);
    }
  }
  return specs;
}

function resolveLocal(fromRel: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const target = normalize(join(dirname(fromRel), spec)).replaceAll("\\", "/");
  return target.startsWith("..") ? null : target;
}

type Node = Record<string, unknown>;

function identName(node: unknown): string | null {
  if (!node || typeof node !== "object") return null;
  const n = node as Node;
  if (typeof n.name === "string") return n.name;
  if (typeof n.value === "string") return n.value;
  return null;
}

function exportedNames(relPath: string, text: string): string[] {
  const parsed = parseSync(relPath, text, { lang: "ts" });
  const body = (parsed.program as unknown as { body?: Node[] }).body ?? [];
  const names: string[] = [];
  for (const stmt of body) {
    if (stmt.type === "ExportDefaultDeclaration") {
      names.push("default");
      continue;
    }
    if (stmt.type !== "ExportNamedDeclaration") continue;
    const decl = stmt.declaration as Node | null | undefined;
    if (decl) {
      const id = identName(decl.id);
      if (id) names.push(id);
      if (decl.type === "VariableDeclaration" && Array.isArray(decl.declarations)) {
        for (const d of decl.declarations as Node[]) {
          const name = identName(d.id);
          if (name) names.push(name);
        }
      }
    }
    if (Array.isArray(stmt.specifiers)) {
      for (const sp of stmt.specifiers as Node[]) {
        const exp = identName(sp.exported);
        if (exp) names.push(exp);
      }
    }
  }
  return names;
}

function collectImportedByFile(): Map<string, Set<string> | "*"> {
  const used = new Map<string, Set<string> | "*">();
  const markAll = (target: string) => used.set(target, "*");
  const mark = (target: string, name: string) => {
    const cur = used.get(target);
    if (cur === "*") return;
    const set = cur ?? new Set<string>();
    set.add(name);
    used.set(target, set);
  };

  const scanDirs = ["src", "tests", "acceptance"];
  for (const dir of scanDirs) {
    const glob = new Bun.Glob("**/*.ts");
    for (const rel of glob.scanSync({ cwd: join(ROOT, dir) })) {
      const fullRel = `${dir}/${rel.replaceAll("\\", "/")}`;
      const text = readFileSync(join(ROOT, fullRel), "utf8");
      const parsed = parseSync(fullRel, text, { lang: "ts" });
      const body = (parsed.program as unknown as { body?: Node[] }).body ?? [];
      for (const stmt of body) {
        const t = stmt.type;
        if (
          t !== "ImportDeclaration" &&
          t !== "ExportNamedDeclaration" &&
          t !== "ExportAllDeclaration"
        )
          continue;
        const source = stmt.source as Node | null | undefined;
        if (!source || typeof source.value !== "string" || !source.value.startsWith(".")) continue;
        const target = normalize(join(dirname(fullRel), source.value)).replaceAll("\\", "/");
        if (!target.startsWith("src/")) continue;
        const targetInSrc = target.slice("src/".length);
        if (t === "ExportAllDeclaration") {
          markAll(targetInSrc);
          continue;
        }
        const specs = Array.isArray(stmt.specifiers) ? (stmt.specifiers as Node[]) : [];
        if (t === "ImportDeclaration" && specs.length === 0) {
          markAll(targetInSrc);
          continue;
        }
        for (const sp of specs) {
          if (sp.type === "ImportNamespaceSpecifier") {
            markAll(targetInSrc);
          } else if (sp.type === "ImportDefaultSpecifier") {
            mark(targetInSrc, "default");
          } else if (sp.type === "ImportSpecifier") {
            const name = identName(sp.imported);
            if (name) mark(targetInSrc, name);
          } else if (sp.type === "ExportSpecifier") {
            const name = identName(sp.local);
            if (name) mark(targetInSrc, name);
          }
        }
      }
    }
  }
  return used;
}

describe("architecture boundaries", () => {
  const files = srcFiles();
  const texts = new Map(files.map((f) => [f, readFileSync(join(SRC, f), "utf8")]));
  const specs = new Map(files.map((f) => [f, extractSpecifiers(f, texts.get(f) ?? "")]));

  test("every file under src/ belongs to a known architectural layer", () => {
    const unlayered = files.filter((f) => layerOf(f) === null);
    expect(unlayered).toEqual([]);
  });

  test("imports obey strict one-way layer boundaries and never cross between commands", () => {
    const violations: string[] = [];
    for (const f of files) {
      const fromLayer = layerOf(f);
      if (!fromLayer) continue;
      for (const spec of specs.get(f) ?? []) {
        const target = resolveLocal(f, spec);
        if (!target) continue;
        const toLayer = layerOf(target);
        if (!toLayer) {
          violations.push(`${f} -> ${target} (unlayered target)`);
          continue;
        }
        if (fromLayer === toLayer) {
          if (fromLayer === "commands" && commandGroupOf(f) !== commandGroupOf(target)) {
            violations.push(`${f} -> ${target} (cross-command import forbidden)`);
          }
          continue;
        }
        if (!ALLOWED_DEPS[fromLayer].includes(toLayer)) {
          violations.push(`${f} [${fromLayer}] -> ${target} [${toLayer}] (layer violation)`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("internal dependency graph has zero cycles", () => {
    const adj = new Map<string, string[]>();
    for (const f of files) {
      const edges: string[] = [];
      for (const spec of specs.get(f) ?? []) {
        const target = resolveLocal(f, spec);
        if (target && texts.has(target)) edges.push(target);
      }
      adj.set(f, edges);
    }

    const state = new Map<string, 0 | 1 | 2>(); // 0 unvisited, 1 visiting, 2 done
    const stack: string[] = [];
    const cycles: string[] = [];

    const dfs = (u: string) => {
      state.set(u, 1);
      stack.push(u);
      for (const v of adj.get(u) ?? []) {
        const st = state.get(v) ?? 0;
        if (st === 1) {
          const idx = stack.indexOf(v);
          cycles.push([...stack.slice(idx), v].join(" -> "));
        } else if (st === 0) {
          dfs(v);
        }
      }
      stack.pop();
      state.set(u, 2);
    };

    for (const f of files) if ((state.get(f) ?? 0) === 0) dfs(f);
    expect(cycles).toEqual([]);
  });

  test("pure modules never perform filesystem, process, or HTTP I/O", () => {
    const violations: string[] = [];
    for (const f of files) {
      const isPure = PURE_PREFIXES.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p));
      if (!isPure) continue;
      for (const spec of specs.get(f) ?? []) {
        if (FORBIDDEN_PURE_IMPORTS.has(spec)) {
          violations.push(`${f}: forbidden pure-layer import "${spec}"`);
        }
      }
      const text = texts.get(f) ?? "";
      if (/\bBun\.(spawn|spawnSync|serve|write|file)\b/.test(text)) {
        violations.push(`${f}: forbidden Bun I/O call in pure module`);
      }
    }
    expect(violations).toEqual([]);
  });

  test("only src/infra/git.ts invokes git subprocesses directly", () => {
    const violations: string[] = [];
    for (const f of files) {
      if (f === "infra/git.ts") continue;
      const text = texts.get(f) ?? "";
      if (/Bun\.spawn(?:Sync)?\(\s*\[\s*["']git["']/.test(text)) {
        violations.push(`${relative(ROOT, join(SRC, f))}: invoke git via src/infra/git.ts`);
      }
    }
    expect(violations).toEqual([]);
  });

  test(`every file under src/ stays within ${MAX_LINES} lines`, () => {
    const oversized: string[] = [];
    for (const f of files) {
      const lines = (texts.get(f) ?? "").split("\n").length;
      if (lines > MAX_LINES) oversized.push(`${f}: ${lines} lines (max ${MAX_LINES})`);
    }
    expect(oversized).toEqual([]);
  });

  test("every exported symbol under src/ is imported by at least one module or test", () => {
    const used = collectImportedByFile();
    const unused: string[] = [];
    for (const f of files) {
      if (f === "cli.ts") continue;
      const exports = exportedNames(f, texts.get(f) ?? "");
      const consumers = used.get(f);
      if (consumers === "*") continue;
      for (const name of exports) {
        if (!consumers?.has(name)) unused.push(`${f}#${name}`);
      }
    }
    expect(unused).toEqual([]);
  });
});
