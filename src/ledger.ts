// The thin ledger: tug/*.yaml (falling back to confidence/*.yaml for backward compatibility).
// Each file declares one area of claims, optional seams, and retired claims.
// Test names are optional: when omitted, tug resolves covering test files from runtime reach.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const SOURCE_KINDS = ["spec", "ticket", "defect", "commit", "type", "impl", "decision"];
export const KINDS = ["glue", "boundary", "contract", "unit"] as const;
export type Kind = (typeof KINDS)[number];
export const SCOPES = ["unit", "integration", "e2e"] as const;
export type Scope = (typeof SCOPES)[number];

export type TestRef = { file: string; name?: string; raw: string };

export type Seam = {
  /** As written: `<file>#<symbol>`. */
  in: string;
  file: string;
  symbol: string;
  code?: string;
  order?: string[];
  /** Hand-written breaks: each replaces `code`. */
  breaks: string[];
  /** false: only `breaks` are applied, no generated ones. */
  generate: boolean;
};

/** Alias kept for compatibility with earlier ADR 0004 terminology. */
export type Join = Seam;

export type Claim = {
  id: string;
  ledger: string;
  kind: Kind;
  scope?: Scope;
  text?: string;
  source?: string;
  /** Primary field (`seams:` in YAML; legacy `joins:` is normalized here too). */
  seams: Seam[];
  /** Alias pointing to the same array as `seams`. */
  joins: Seam[];
  tests: TestRef[];
  assumes: string[];
  fakes: string[];
  contract?: string;
  against: string[];
};

export type Retired = { id: string; ledger: string; reason?: string; replacedBy?: string };

export type Problem = {
  code: string;
  level: "error" | "warning";
  ledger: string;
  claim?: string;
  message: string;
  /** What the problem is about, by field, shown under the message. */
  fields?: Record<string, string>;
  fix: string;
};

export type Ledger = { claims: Claim[]; retired: Retired[]; problems: Problem[] };

const CLAIM_FIELDS = new Set([
  "text",
  "source",
  "kind",
  "scope",
  "seams",
  "joins",
  "assumes",
  "fakes",
  "tests",
  "contract",
  "against",
]);
const SEAM_FIELDS = new Set(["in", "code", "order", "breaks", "generate"]);
const RETIRED_FIELDS = new Set(["reason", "replaced-by"]);
const KEY = /^[\w.-]+#[\w.-]+$/;

const isMap = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const list = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

export function parseTest(raw: string): TestRef {
  const [file, ...name] = raw.split(" > ");
  const ref: TestRef = { file: (file as string).trim(), raw };
  if (name.length) ref.name = name.join(" > ").trim();
  return ref;
}

/** A claim named inside an area may leave the area out. */
const qualify = (area: string, id: string) => (id.includes("/") ? id : `${area}/${id}`);

export function parseLedger(text: string, ledger: string): Ledger {
  const out: Ledger = { claims: [], retired: [], problems: [] };
  const problem = (p: Omit<Problem, "ledger">) => out.problems.push({ ledger, ...p });
  const malformed = (message: string, fix: string, claim?: string) =>
    problem({ code: "E100", level: "error", message, fix, ...(claim ? { claim } : {}) });

  let doc: unknown;
  try {
    doc = Bun.YAML.parse(text);
  } catch (e) {
    malformed(`cannot parse YAML: ${(e as Error).message}`, "Fix the YAML syntax.");
    return out;
  }
  if (!isMap(doc) || typeof doc.area !== "string" || doc.area === "") {
    malformed("missing `area`", "Add `area: <name>` at the top of the ledger file.");
    return out;
  }
  const area = doc.area;
  if (doc.claims !== undefined && !isMap(doc.claims)) {
    malformed("`claims` must be a mapping", "Place `<node>#<name>:` entries under `claims:`.");
    return out;
  }

  for (const [key, body] of Object.entries(doc.claims ?? {})) {
    const id = `${area}/${key}`;
    if (!KEY.test(key)) {
      malformed(
        `claim key "${key}" must have the form <node>#<name>`,
        'Use a key like "validation#clear-on-fix".',
        id,
      );
      continue;
    }
    const r = isMap(body) ? body : {};
    for (const f of Object.keys(r))
      if (!CLAIM_FIELDS.has(f))
        problem({
          code: "W203",
          level: "warning",
          claim: id,
          message: `unknown field "${f}"`,
          fix: `Check spelling. Allowed fields: ${[...CLAIM_FIELDS].join(", ")}.`,
        });
    const kind = r.kind ?? "glue";
    if (!KINDS.includes(kind as Kind)) {
      malformed(`unsupported kind "${String(kind)}"`, `Use one of: ${KINDS.join(", ")}.`, id);
      continue;
    }
    let scope: Scope | undefined;
    if (r.scope !== undefined) {
      if (!SCOPES.includes(r.scope as Scope)) {
        malformed(
          `unsupported scope "${String(r.scope)}"`,
          `Use one of: ${SCOPES.join(", ")}.`,
          id,
        );
        continue;
      }
      scope = r.scope as Scope;
    }
    const rawSeams = r.seams !== undefined ? list(r.seams) : list(r.joins);
    const fieldName = r.seams !== undefined ? "seams" : "joins";
    const seams: Seam[] = [];
    let bad = false;
    for (const [i, j] of rawSeams.entries()) {
      const where = `${fieldName}[${i}]`;
      if (!isMap(j) || typeof j.in !== "string") {
        malformed(`${where} is missing "in"`, "Write `in: <file>#<symbol>`.", id);
        bad = true;
        continue;
      }
      const hash = j.in.indexOf("#");
      if (hash <= 0 || hash === j.in.length - 1) {
        malformed(
          `${where}.in "${j.in}" must contain #<symbol>`,
          "Write `in: <file>#<symbol>` naming the enclosing function or object path.",
          id,
        );
        bad = true;
        continue;
      }
      for (const f of Object.keys(j))
        if (!SEAM_FIELDS.has(f))
          problem({
            code: "W203",
            level: "warning",
            claim: id,
            message: `unknown field "${f}" in ${where}`,
            fix: `Check spelling. Allowed fields: ${[...SEAM_FIELDS].join(", ")}.`,
          });
      const code = typeof j.code === "string" ? j.code : undefined;
      const order = Array.isArray(j.order) ? j.order.map(String) : undefined;
      if (code === undefined && order === undefined) {
        malformed(
          `${where} needs either "code" or "order"`,
          "Add `code: <unique snippet in symbol>` or `order: [firstCall, secondCall]`.",
          id,
        );
        bad = true;
        continue;
      }
      const breaks = list(j.breaks);
      if (breaks.some((b) => typeof b !== "string") || (breaks.length && code === undefined)) {
        malformed(
          `${where}.breaks must be a list of replacement strings for "code"`,
          'Use `breaks: ["", "..."]`.',
          id,
        );
        bad = true;
        continue;
      }
      if (j.generate !== undefined && typeof j.generate !== "boolean") {
        malformed(`${where}.generate must be true or false`, "Use `generate: false`.", id);
        bad = true;
        continue;
      }
      const seam: Seam = {
        in: j.in,
        file: j.in.slice(0, hash),
        symbol: j.in.slice(hash + 1),
        breaks: breaks as string[],
        generate: j.generate !== false,
      };
      if (code !== undefined) seam.code = code;
      if (order !== undefined) seam.order = order;
      seams.push(seam);
    }
    const tests = list(r.tests);
    if (tests.some((t) => typeof t !== "string" || t.trim() === "")) {
      malformed(
        "tests must be a list of non-empty strings",
        'Use `tests: ["path/to/file.test.ts"]` or omit `tests` to resolve via runtime reach.',
        id,
      );
      bad = true;
    }
    if (bad) continue;
    const claim: Claim = {
      id,
      ledger,
      kind: kind as Kind,
      ...(scope !== undefined ? { scope } : {}),
      seams,
      joins: seams,
      tests: (tests as string[]).map(parseTest),
      assumes: list(r.assumes).map((a) => qualify(area, String(a))),
      fakes: list(r.fakes).map(String),
      ...(typeof r.contract === "string" && r.contract.trim() !== ""
        ? { contract: r.contract.trim() }
        : {}),
      against: list(r.against).map(String),
    };
    if (typeof r.text === "string") claim.text = r.text;
    if (typeof r.source === "string" && r.source.trim() !== "") claim.source = r.source.trim();
    out.claims.push(claim);
  }

  if (doc.retired !== undefined && !isMap(doc.retired)) {
    malformed(
      "`retired` must be a mapping",
      "Place `<node>#<name>:` entries with `reason:` under `retired:`.",
    );
    return out;
  }
  for (const [key, body] of Object.entries(doc.retired ?? {})) {
    const id = `${area}/${key}`;
    const r = isMap(body) ? body : {};
    for (const f of Object.keys(r))
      if (!RETIRED_FIELDS.has(f))
        problem({
          code: "W203",
          level: "warning",
          claim: id,
          message: `unknown field "${f}" in retired`,
          fix: "Allowed fields: reason, replaced-by.",
        });
    const ret: Retired = { id, ledger };
    if (typeof r.reason === "string" && r.reason.trim() !== "") ret.reason = r.reason.trim();
    if (typeof r["replaced-by"] === "string") ret.replacedBy = qualify(area, r["replaced-by"]);
    out.retired.push(ret);
  }
  return out;
}

export const LEDGER_DIR = "tug";
export const LEGACY_LEDGER_DIR = "confidence";
export const LEDGER_DIRS = [LEDGER_DIR, LEGACY_LEDGER_DIR] as const;

/** Resolves the active ledger directory in `root` (`tug` if present, else `confidence` if present, else `tug`). */
export function activeLedgerDir(root: string): string {
  if (existsSync(join(root, LEDGER_DIR))) return LEDGER_DIR;
  if (existsSync(join(root, LEGACY_LEDGER_DIR))) return LEGACY_LEDGER_DIR;
  return LEDGER_DIR;
}

/** All ledger files under `tug/*.yaml` and `confidence/*.yaml`, in a stable order. */
export function ledgerFiles(root: string): string[] {
  const out: string[] = [];
  for (const dir of LEDGER_DIRS) {
    try {
      for (const n of readdirSync(join(root, dir))
        .filter((f) => f.endsWith(".yaml"))
        .sort())
        out.push(`${dir}/${n}`);
    } catch {}
  }
  return out;
}

/** Every ledger file together. A claim defined twice is a problem. */
export function mergeLedgers(parts: Ledger[]): Ledger {
  const all: Ledger = {
    claims: parts.flatMap((p) => p.claims),
    retired: parts.flatMap((p) => p.retired),
    problems: parts.flatMap((p) => p.problems),
  };
  const seen = new Map<string, string>();
  for (const c of all.claims) {
    const first = seen.get(c.id);
    if (first !== undefined)
      all.problems.push({
        code: "E100",
        level: "error",
        ledger: c.ledger,
        claim: c.id,
        message: `duplicate claim "${c.id}" (already defined in ${first})`,
        fix: "Rename one of the claims or merge them into a single entry.",
      });
    else seen.set(c.id, c.ledger);
  }
  return all;
}

export async function loadLedger(root: string): Promise<Ledger> {
  const parts: Ledger[] = [];
  for (const f of ledgerFiles(root))
    parts.push(parseLedger(await Bun.file(join(root, f)).text(), f));
  return mergeLedgers(parts);
}
