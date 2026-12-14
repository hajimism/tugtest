// `tug guard` command orchestration: ratchet CI gate with holdout breaks and disclosed repro state.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { hiddenCandidates, pickHidden } from "../../ast/hidden.ts";
import { applyEdit } from "../../ast/script.ts";
import { findSymbol, parseSource } from "../../ast/source.ts";
import { sha256 } from "../../core/hash.ts";
import type { RunnerOption, Span } from "../../core/types.ts";
import { verifyClaims } from "../../engine/verify.ts";
import { gitTry } from "../../infra/git.ts";
import { SOURCE_FILE_PATTERN } from "../../infra/test-discovery.ts";
import { isCaptured } from "../../ledger/captured.ts";
import { ledgerAt } from "../../ledger/git-ledger.ts";
import { type Claim, LEDGER_DIRS, loadLedger, type Seam } from "../../ledger/schema.ts";
import { STATE_DIR, saveDisclosed } from "../../ledger/state.ts";
import { inputGraph, reuseReason } from "./inputs.ts";
import {
  breakKey,
  computeChanges,
  extractDisclosed,
  type GuardClaim,
  type GuardFile,
  type GuardReport,
  indexBaseline,
} from "./ratchet.ts";

export { formatComment, formatGuard } from "./format.ts";

export const BASELINE = `${STATE_DIR}/baseline.json`;
export const GUARD_OUT = `${STATE_DIR}/guard.json`;

type GuardOptions = {
  baseline: string;
  out: string;
  base?: string;
  all: boolean;
  incremental?: string;
  requireBaseline?: boolean;
  jobs?: number;
  runner?: RunnerOption;
  seed?: string;
  timeoutMs: number;
  log?: (line: string) => void;
};

function readFile(root: string, path: string): string | undefined {
  const f = join(root, path);
  return existsSync(f) ? readFileSync(f, "utf8") : undefined;
}

function fingerprint(
  root: string,
  c: Claim,
): { entry: string; joins: string[]; tests: Record<string, string> } {
  // Re-prove older cached results when the evidence policy or generated breaks change.
  const entry = sha256(
    JSON.stringify({ evidenceVersion: 2, seams: c.seams, tests: c.tests.map((t) => t.raw) }),
  );
  const joins = c.seams.map((j: Seam) => {
    const text = readFile(root, j.file);
    if (text === undefined) return "missing";
    const s = findSymbol(parseSource(j.file, text), j.symbol);
    if (!s.ok) return "missing";
    return `${sha256(text.slice(s.symbol.start, s.symbol.end))} ${sha256(j.code ?? (j.order ? `order:${j.order.join("->")}` : ""))}`;
  });
  const tests: Record<string, string> = {};
  for (const f of new Set(c.tests.map((t) => t.file))) {
    const text = readFile(root, f);
    tests[f] = text === undefined ? "missing" : sha256(text);
  }
  return { entry, joins, tests };
}

function hiddenFor(seed: string, j: Seam, text: string, loc: Span, symbolLoc: Span) {
  const keyCode = j.code ?? (j.order ? `order:${j.order.join("->")}` : "");
  if (keyCode === "") return [];
  const own = new Set(
    j.breaks.map((b) => applyEdit(text, { start: loc.start, end: loc.end, text: b })),
  );
  let region = loc;
  let candidates = hiddenCandidates(j.file, text, loc).filter(
    (h) => !own.has(applyEdit(text, h.edit)),
  );
  if (candidates.length < 2 && symbolLoc.end > symbolLoc.start) {
    region = symbolLoc;
    candidates = hiddenCandidates(j.file, text, symbolLoc).filter(
      (h) => !own.has(applyEdit(text, h.edit)),
    );
  }
  return pickHidden(candidates, { seed, join: { in: j.in, code: keyCode }, loc: region });
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function guard(root: string, opts: GuardOptions): Promise<GuardReport> {
  const t0 = performance.now();
  const ledger = await loadLedger(root);
  const text = readFile(root, opts.baseline);
  let baseline: GuardFile | undefined;
  if (text !== undefined) {
    const parsed = JSON.parse(text) as Partial<GuardFile>;
    if (parsed.version !== 1 || typeof parsed.claims !== "object" || parsed.claims === null)
      throw new Error(`invalid baseline file: ${opts.baseline}`);
    baseline = parsed as GuardFile;
  }

  const baselineMissing = baseline === undefined && Boolean(opts.requireBaseline);
  const before = baseline?.claims ?? {};

  let diffFiles: Set<string> = new Set();
  const ledgerChanged: string[] = [];
  if (opts.base !== undefined) {
    const diffRes = gitTry(root, ["diff", "--name-only", opts.base]);
    if (diffRes.ok) {
      diffFiles = new Set(diffRes.out.split("\n").filter(Boolean));
      for (const f of diffFiles) {
        if (LEDGER_DIRS.some((d) => f.startsWith(`${d}/`))) ledgerChanged.push(f);
      }
    }
  }
  const hasSharedSourceDiff = [...diffFiles].some(
    (f) => SOURCE_FILE_PATTERN.test(f) && !LEDGER_DIRS.some((d) => f.startsWith(`${d}/`)),
  );

  const prints = new Map(ledger.claims.map((c) => [c.id, fingerprint(root, c)]));
  const graph = opts.incremental
    ? inputGraph(root, {
        context: opts.incremental,
        timeoutMs: opts.timeoutMs,
        runner: opts.runner ?? "auto",
        ...(opts.seed ? { seed: opts.seed } : {}),
      })
    : undefined;
  const keys = new Map<string, string>();
  const reasons: Record<string, number> = {};
  const now = Date.now();
  const decide = (c: Claim) => {
    const b = before[c.id],
      p = prints.get(c.id);
    const key = graph?.(c);
    if (key) keys.set(c.id, key);
    if (opts.all) return "forced";
    if (!b) return "new";
    if (b.entry !== p?.entry || !same(b.joins, p?.joins) || !same(b.tests, p?.tests))
      return "claim";
    if (graph) return reuseReason(b, key, now);
    if (isCaptured(c.id)) return "historical";
    if (b.inputs) return "mode";
    if (hasSharedSourceDiff) {
      if (c.seams.some((s) => diffFiles.has(s.file))) return "diff";
      for (const tf of c.tests.map((t) => t.file)) {
        if (diffFiles.has(tf)) return "diff";
        const tfText = readFile(root, tf);
        if (tfText) {
          for (const df of diffFiles) {
            const stem = df
              .split("/")
              .pop()
              ?.replace(/\.[cm]?[jt]sx?$/, "");
            if (stem && tfText.includes(stem)) return "diff";
          }
        }
      }
    }
    return "legacy";
  };
  const redo = ledger.claims.filter((c) => {
    const why = decide(c);
    reasons[why] = (reasons[why] ?? 0) + 1;
    return why !== "matched" && why !== "legacy";
  });

  const index = indexBaseline(before);
  const seed = opts.seed;
  const proof =
    redo.length === 0
      ? {
          commit: gitTry(root, ["rev-parse", "--verify", "HEAD"]).out.trim(),
          startedAt: new Date().toISOString(),
          claims: [],
          testRuns: 0,
        }
      : await verifyClaims(root, redo, {
          timeoutMs: opts.timeoutMs,
          includeDisclosed: false,
          ...(opts.jobs !== undefined ? { jobs: opts.jobs } : {}),
          ...(opts.runner !== undefined ? { runner: opts.runner } : {}),
          ...(opts.log ? { log: opts.log } : {}),
          ...(seed
            ? {
                extraBreaks: (_c: Claim, j: Seam, t: string, loc: Span, symbolLoc: Span) =>
                  hiddenFor(seed, j, t, loc, symbolLoc),
              }
            : {}),
          recheck: (c, j, br) =>
            (isCaptured(c.id) && br.from === "ledger") ||
            index.detectedBefore.has(`${c.id}\0${breakKey(j, br)}`) ||
            index.losesHold(c.id, j, br),
        });

  const result: GuardFile = {
    version: 1,
    ...(proof.commit ? { commit: proof.commit } : {}),
    at: proof.startedAt,
    seeded: seed !== undefined,
    claims: {},
  };
  const byId = new Map(proof.claims.map((x) => [x.id, x]));
  const reuse: GuardReport["reuse"] = {
    verified: redo.length,
    reused: ledger.claims.length - redo.length,
    reasons,
  };
  for (const c of ledger.claims) {
    const p = prints.get(c.id) as ReturnType<typeof fingerprint>;
    const fresh = byId.get(c.id);
    const inputs = keys.get(c.id);
    if (fresh)
      result.claims[c.id] = {
        state: fresh.state,
        carried: false,
        verifiedAt: proof.startedAt,
        ...(inputs ? { inputs } : {}),
        ...p,
        result: fresh,
      };
    else {
      const old = before[c.id] as GuardClaim;
      result.claims[c.id] = { ...old, carried: true };
      if (old.verifiedAt && (!reuse.oldest || old.verifiedAt < reuse.oldest))
        reuse.oldest = old.verifiedAt;
    }
  }

  const live = new Set(ledger.claims.map((c) => c.id));
  const goneIds = new Set(Object.keys(before).filter((id) => !live.has(id)));
  if (opts.base !== undefined) {
    const then = ledgerAt(root, opts.base);
    if (then === undefined) throw new Error(`--base ${opts.base}: commit not found`);
    for (const c of then.claims) if (!live.has(c.id)) goneIds.add(c.id);
  }

  const changes = computeChanges({
    claims: ledger.claims,
    retired: ledger.retired,
    before,
    after: result.claims,
    goneIds,
    index,
  });
  const disclosed = extractDisclosed(ledger.claims, result.claims);

  mkdirSync(dirname(join(root, opts.out)), { recursive: true });
  writeFileSync(join(root, opts.out), `${JSON.stringify(result, null, 2)}\n`);
  saveDisclosed(root, disclosed);

  return {
    version: 1,
    ok:
      !baselineMissing && !changes.some((c) => c.change === "regressed" || c.change === "removed"),
    baseline: baseline === undefined ? null : opts.baseline,
    ...(baselineMissing ? { baselineMissing: true } : {}),
    ...(opts.base !== undefined ? { base: opts.base } : {}),
    ledgerChanged,
    changes,
    disclosed,
    reuse,
    testRuns: proof.testRuns,
    ms: Math.round(performance.now() - t0),
    result,
  };
}
