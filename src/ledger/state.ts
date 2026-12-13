// Local state under .tug/: per-claim prove results and disclosed hidden breaks for local repro.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sha256 } from "../core/hash.ts";
import type { ClaimResult, ClaimState, DisclosedBreak, Proof } from "../core/types.ts";
import type { Claim } from "./schema.ts";

export const STATE_DIR = ".tug";
const RESULTS = `${STATE_DIR}/results.json`;
const DISCLOSED = `${STATE_DIR}/disclosed.json`;

type SavedClaim = {
  state: ClaimState;
  at: string;
  commit?: string;
  dirty: boolean;
  /** sha256 of each test file, so a changed test can be told apart. */
  tests: Record<string, string>;
  result: ClaimResult;
};

type Results = { version: 1; claims: Record<string, SavedClaim> };
type DisclosedFile = { version: 1; breaks: DisclosedBreak[] };

export function readResults(root: string): Results {
  const f = join(root, RESULTS);
  if (!existsSync(f)) return { version: 1, claims: {} };
  try {
    const r = JSON.parse(readFileSync(f, "utf8")) as Results;
    return r.version === 1 ? r : { version: 1, claims: {} };
  } catch {
    return { version: 1, claims: {} };
  }
}

/** Only the claims in `p` are replaced; the others keep their last result. */
export function saveResults(root: string, p: Proof, claims: Claim[]): void {
  const saved = readResults(root);
  for (const r of p.claims) {
    const c = claims.find((x) => x.id === r.id);
    const tests: Record<string, string> = {};
    for (const f of new Set(c?.tests.map((t) => t.file) ?? [])) {
      const path = join(root, f);
      tests[f] = existsSync(path) ? sha256(readFileSync(path, "utf8")) : "missing";
    }
    saved.claims[r.id] = {
      state: r.state,
      at: p.startedAt,
      ...(p.commit ? { commit: p.commit } : {}),
      dirty: p.dirty,
      tests,
      result: r,
    };
  }
  const sorted: Results = { version: 1, claims: {} };
  for (const k of Object.keys(saved.claims).sort())
    sorted.claims[k] = saved.claims[k] as SavedClaim;
  mkdirSync(join(root, STATE_DIR), { recursive: true });
  writeFileSync(join(root, RESULTS), `${JSON.stringify(sorted, null, 2)}\n`);
}

export function readDisclosed(root: string): DisclosedBreak[] {
  const f = join(root, DISCLOSED);
  if (!existsSync(f)) return [];
  try {
    const doc = JSON.parse(readFileSync(f, "utf8")) as DisclosedFile;
    return doc.version === 1 && Array.isArray(doc.breaks) ? doc.breaks : [];
  } catch {
    return [];
  }
}

export function saveDisclosed(root: string, breaks: DisclosedBreak[]): void {
  const f = join(root, DISCLOSED);
  mkdirSync(dirname(f), { recursive: true });
  const doc: DisclosedFile = { version: 1, breaks };
  writeFileSync(f, `${JSON.stringify(doc, null, 2)}\n`);
}
