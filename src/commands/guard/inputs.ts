// Conservative fingerprints for hermetic Bun tests with local static imports.
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, posix } from "node:path";
import { isNode, scriptAt, walk } from "../../ast/script.ts";
import { sha256 } from "../../core/hash.ts";
import type { RunnerOption } from "../../core/types.ts";
import { gitTry } from "../../infra/git.ts";
import type { Claim } from "../../ledger/schema.ts";
import type { GuardClaim } from "./ratchet.ts";

const AGE = 24 * 60 * 60 * 1000;
const AMBIENT =
  /\b(?:Bun|Date|performance|crypto|Temporal|process|require|eval|fetch|globalThis|WebSocket|Worker|Deno|XMLHttpRequest|Function)\b/;
const RANDOM = /\brandom\b/;
const SOURCE = /\.(?:[cm]?[jt]s)$/;
const CONFIG =
  /(?:^|\/)(?:package\.json|bunfig\.toml|(?:ts|js)config[^/]*\.json|bun\.lockb?|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|\.env[^/]*)$/;

type Inputs = { context: string | null; runner: RunnerOption; timeoutMs: number; seed?: string };
type Module = { digest: string; deps: string[]; bunTest: boolean };

export function inputGraph(root: string, options: Inputs) {
  const real = realpathSync(root);
  const listing = gitTry(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  const listed = new Set(listing.out.split("\0").filter(Boolean));
  function read(file: string) {
    const path = join(root, file);
    if (
      !listed.has(file) ||
      !lstatSync(path, { throwIfNoEntry: false })?.isFile() ||
      realpathSync(path) !== join(real, file)
    )
      return;
    return readFileSync(path, "utf8");
  }
  const settings: string[] = [];
  let supported = listing.ok && ["auto", "bun"].includes(options.runner);
  for (const f of [...listed].filter((f) => CONFIG.test(f)).sort()) {
    const text = read(f);
    if (
      text === undefined ||
      f.endsWith("bun.lockb") ||
      (f.endsWith("bunfig.toml") && /preload/.test(text))
    )
      supported = false;
    else settings.push(f, sha256(text));
  }
  const context = sha256(
    JSON.stringify([1, Bun.version, process.platform, process.arch, options, settings]),
  );
  const memo = new Map<string, Module | undefined>();
  function inspect(file: string): Module | undefined {
    if (memo.has(file)) return memo.get(file);
    memo.set(file, undefined);
    if (!SOURCE.test(file)) return;
    const text = read(file);
    if (text === undefined || RANDOM.test(text)) return;
    const parsed = scriptAt(file, text, { start: 0, end: text.length });
    if (parsed.error) return;
    let safe = true;
    const result: Module = { digest: sha256(text), deps: [], bunTest: false };
    walk(parsed.program, (n) => {
      if (!safe) return;
      if (
        n.type === "ImportExpression" ||
        n.type === "MetaProperty" ||
        n.type === "TSImportEqualsDeclaration" ||
        (n.type === "Identifier" && AMBIENT.test(String(n.name)))
      )
        safe = false;
      if (
        !["ImportDeclaration", "ExportNamedDeclaration", "ExportAllDeclaration"].includes(n.type) ||
        !isNode(n.source)
      )
        return;
      const spec = String(n.source.value);
      if (spec === "bun:test") {
        result.bunTest = true;
        return;
      }
      if (!/^\.\.?\//.test(spec) || /[?#%\\]/.test(spec)) {
        safe = false;
        return;
      }
      const path = posix.join(posix.dirname(file), spec);
      if (path.startsWith("../")) {
        safe = false;
        return;
      }
      const hits = [
        path,
        ...[".ts", ".js", ".mts", ".mjs", ".cts", ".cjs", ".tsx", ".jsx", ".json"].map(
          (ext) => path + ext,
        ),
      ].filter((x) => listed.has(x));
      if (hits.length !== 1 || !hits[0]) {
        safe = false;
        return;
      }
      result.deps.push(hits[0]);
    });
    if (!safe) return;
    memo.set(file, result);
    return result;
  }
  return (claim: Claim) => {
    if (!supported || !claim.tests.length || claim.tests.some((t) => !inspect(t.file)?.bunTest))
      return;
    if (
      claim.seams.some((s) =>
        s.breaks.some((b) => AMBIENT.test(b) || RANDOM.test(b) || /\b(?:import|export)\b/.test(b)),
      )
    )
      return;
    const pending = new Set([...claim.tests.map((t) => t.file), ...claim.seams.map((s) => s.file)]);
    const parts: string[] = [];
    for (const file of pending) {
      const mod = inspect(file);
      if (!mod) return;
      parts.push(file, mod.digest);
      for (const dep of mod.deps) pending.add(dep);
    }
    return sha256(JSON.stringify([context, parts]));
  };
}

export function reuseReason(old: GuardClaim | undefined, key: string | undefined, now: number) {
  if (!key) return "untracked";
  if (!old) return "new";
  if (old.state !== "held" || old.result.state !== "held") return "not-held";
  if (key !== old.inputs) return "inputs";
  const at = Date.parse(old.verifiedAt ?? "");
  if (!Number.isFinite(at) || at > now || now - at >= AGE) return "expired";
  return "matched";
}
