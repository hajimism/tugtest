// tug guard: the ratchet CI gate. Stops only when previously won confidence is lost:
//   - a baseline-detected break now survives twice in a row           -> stop
//   - a baseline-held claim loses reach (unreached)                   -> stop
//   - a baseline-held claim degrades to undetermined (flake/timeout)  -> stop
//   - a claim is removed without a `retired` reason                   -> stop
//   - `--require-baseline` is set and the baseline file is missing    -> stop (fail-closed)
//   - new/unheld claims and new breaks on unchanged seams             -> report only
//
// Disclosed hidden breaks are persisted to `.tug/disclosed.json` so `tug prove` reproduces them.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ledgerAt } from "./check.ts";
import { hiddenCandidates, pickHidden } from "./hidden.ts";
import { type Claim, LEDGER_DIRS, loadLedger, type Seam } from "./ledger.ts";
import {
  type BreakResult,
  type ClaimResult,
  type ClaimState,
  type JoinResult,
  prove,
  sha256,
} from "./prove.ts";
import { type DisclosedBreak, MARK, STATE_DIR, saveDisclosed } from "./results.ts";
import type { RunnerOption } from "./run.ts";
import { applyEdit, type Span } from "./script.ts";
import { findSymbol, parseSource } from "./symbols.ts";

export const BASELINE = `${STATE_DIR}/baseline.json`;
export const GUARD_OUT = `${STATE_DIR}/guard.json`;

export type GuardClaim = {
  state: ClaimState;
  /** True when this run took the claim from the baseline instead of proving it. */
  carried: boolean;
  /** What the claim was proved against: its ledger entry, each seam's symbol, each test file. */
  entry: string;
  joins: string[];
  tests: Record<string, string>;
  result: ClaimResult;
};

export type GuardFile = {
  version: 1;
  commit?: string;
  at: string;
  /** Whether hidden breaks were applied (TUG_SEED or CT_SEED was set). */
  seeded: boolean;
  claims: Record<string, GuardClaim>;
};

export type Change = {
  id: string;
  change: "regressed" | "improved" | "redone" | "new" | "removed" | "unchanged";
  from?: ClaimState;
  to?: ClaimState;
  reasons: string[];
};

export type Disclosed = DisclosedBreak;

export type GuardReport = {
  version: 1;
  ok: boolean;
  /** The baseline file read, or null when there was none. */
  baseline: string | null;
  baselineMissing?: boolean;
  base?: string;
  ledgerChanged: string[];
  changes: Change[];
  disclosed: Disclosed[];
  testRuns: number;
  ms: number;
  result: GuardFile;
};

export type GuardOptions = {
  baseline: string;
  out: string;
  base?: string;
  all: boolean;
  requireBaseline?: boolean;
  jobs?: number;
  runner?: RunnerOption;
  seed?: string;
  timeoutMs: number;
  log?: (line: string) => void;
};

export const joinKey = (j: Pick<JoinResult, "in" | "code" | "symbolHash">) =>
  [j.in, j.code, j.symbolHash].join("\0");

export const breakKey = (j: Pick<JoinResult, "in" | "code">, b: BreakResult) =>
  [j.in, j.code, b.from, b.kind, b.replaces, b.with].join("\0");

function readFile(root: string, path: string): string | undefined {
  const f = join(root, path);
  return existsSync(f) ? readFileSync(f, "utf8") : undefined;
}

function git(root: string, args: string[]): { ok: boolean; out: string } {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout.toString() };
}

/** The fingerprint a claim is proved against: its seams' symbols and its test files, as they are. */
function fingerprint(
  root: string,
  c: Claim,
): { entry: string; joins: string[]; tests: Record<string, string> } {
  const entry = sha256(JSON.stringify({ seams: c.seams, tests: c.tests.map((t) => t.raw) }));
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

/** Hidden breaks for a seam: candidates in the seam code, falling back to enclosing symbol if empty. */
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
  // If the pinned line has fewer than 2 hidden candidates, widen to the enclosing symbol so agents
  // cannot exhaustively game a 1-line seam.
  if (candidates.length < 2 && symbolLoc.end > symbolLoc.start) {
    region = symbolLoc;
    candidates = hiddenCandidates(j.file, text, symbolLoc).filter(
      (h) => !own.has(applyEdit(text, h.edit)),
    );
  }
  return pickHidden(candidates, { seed, join: { in: j.in, code: keyCode }, loc: region });
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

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

  // Detect changed files relative to `--base` so helper/downstream changes and ledger edits are visible.
  let diffFiles: Set<string> = new Set();
  const ledgerChanged: string[] = [];
  if (opts.base !== undefined) {
    const diffRes = git(root, ["diff", "--name-only", opts.base]);
    if (diffRes.ok) {
      diffFiles = new Set(diffRes.out.split("\n").filter(Boolean));
      for (const f of diffFiles) {
        if (LEDGER_DIRS.some((d) => f.startsWith(`${d}/`))) ledgerChanged.push(f);
      }
    }
  }
  // If any shared non-ledger source or test helper changed in `--base`, check whether it could affect a claim.
  const hasSharedSourceDiff = [...diffFiles].some(
    (f) =>
      /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/.test(f) &&
      !LEDGER_DIRS.some((d) => f.startsWith(`${d}/`)),
  );

  const prints = new Map(ledger.claims.map((c) => [c.id, fingerprint(root, c)]));
  const redo = ledger.claims.filter((c) => {
    const b = before[c.id];
    const p = prints.get(c.id);
    if (
      opts.all ||
      b === undefined ||
      b.entry !== p?.entry ||
      !same(b.joins, p?.joins) ||
      !same(b.tests, p?.tests)
    )
      return true;
    // Re-verify if a changed file in `--base` is imported by any of this claim's test files, or is a seam file.
    if (hasSharedSourceDiff) {
      if (c.seams.some((s) => diffFiles.has(s.file))) return true;
      for (const tf of c.tests.map((t) => t.file)) {
        if (diffFiles.has(tf)) return true;
        const tfText = readFile(root, tf);
        if (tfText) {
          for (const df of diffFiles) {
            const stem = df
              .split("/")
              .pop()
              ?.replace(/\.[cm]?[jt]sx?$/, "");
            if (stem && tfText.includes(stem)) return true;
          }
        }
      }
    }
    return false;
  });

  const detectedBefore = new Set<string>();
  const hadBefore = new Set<string>();
  const joinsBefore = new Set<string>();
  for (const b of Object.values(before))
    for (const j of b.result.joins) {
      joinsBefore.add(`${b.result.id}\0${joinKey(j)}`);
      for (const br of j.breaks) {
        hadBefore.add(`${b.result.id}\0${breakKey(j, br)}`);
        if (br.outcome === "detected") detectedBefore.add(`${b.result.id}\0${breakKey(j, br)}`);
      }
    }
  const heldBefore = (id: string) => before[id]?.state === "held";
  const losesHold = (id: string, j: JoinResult, br: BreakResult) =>
    heldBefore(id) &&
    (hadBefore.has(`${id}\0${breakKey(j, br)}`) || !joinsBefore.has(`${id}\0${joinKey(j)}`));

  const seed = opts.seed;
  const proof = await prove(root, redo, {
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
      detectedBefore.has(`${c.id}\0${breakKey(j, br)}`) || losesHold(c.id, j, br),
  });

  const result: GuardFile = {
    version: 1,
    ...(proof.commit ? { commit: proof.commit } : {}),
    at: proof.startedAt,
    seeded: seed !== undefined,
    claims: {},
  };
  for (const c of ledger.claims) {
    const p = prints.get(c.id) as ReturnType<typeof fingerprint>;
    const fresh = proof.claims.find((x) => x.id === c.id);
    if (fresh) result.claims[c.id] = { state: fresh.state, carried: false, ...p, result: fresh };
    else result.claims[c.id] = { ...(before[c.id] as GuardClaim), carried: true };
  }

  // Compute ratchet changes against baseline.
  const changes: Change[] = [];
  const retired = new Map(ledger.retired.map((r) => [r.id, r]));
  const live = new Set(ledger.claims.map((c) => c.id));
  const gone = new Set(Object.keys(before).filter((id) => !live.has(id)));
  if (opts.base !== undefined) {
    const then = ledgerAt(root, opts.base);
    if (then === undefined) throw new Error(`--base ${opts.base}: commit not found`);
    for (const c of then.claims) if (!live.has(c.id)) gone.add(c.id);
  }
  for (const id of [...gone].sort()) {
    const r = retired.get(id);
    if (r?.reason === undefined)
      changes.push({
        id,
        change: "removed",
        ...(before[id] ? { from: before[id].state } : {}),
        reasons: ["claim removed without a reason in `retired`"],
      });
  }
  for (const c of ledger.claims) {
    const now = result.claims[c.id] as GuardClaim;
    const was = before[c.id];
    if (was === undefined) {
      changes.push({ id: c.id, change: "new", to: now.state, reasons: [] });
      continue;
    }
    const reasons: string[] = [];
    for (const j of now.result.joins)
      for (const br of j.breaks)
        if (br.outcome === "survived" && detectedBefore.has(`${c.id}\0${breakKey(j, br)}`))
          reasons.push(
            `previously detected break survived twice: ${j.in} "${oneLine(j.code)}" (${br.doing})`,
          );

    if (was.state === "held" && !now.carried) {
      // Lost reach.
      for (const j of now.result.joins)
        if (!j.reached)
          reasons.push(`previously held claim lost reach: ${j.in} is no longer reached`);
      // Survival of a baseline break or a break on a changed seam.
      for (const j of now.result.joins)
        for (const br of j.breaks)
          if (
            br.outcome === "survived" &&
            !detectedBefore.has(`${c.id}\0${breakKey(j, br)}`) &&
            losesHold(c.id, j, br)
          )
            reasons.push(
              `previously held claim lost hold: ${j.in} "${oneLine(j.code)}" (${br.doing})`,
            );
      // Degradation to undetermined (flake, timeout, slow, broken test): close the ratchet loophole!
      if (now.state === "undetermined" && reasons.length === 0) {
        reasons.push(
          `previously held claim degraded to undetermined: ${now.result.reason ?? "unconfirmed breaks (timeout/slow/unstable)"}`,
        );
      }
    }

    const change: Change["change"] = reasons.length
      ? "regressed"
      : now.carried
        ? "unchanged"
        : was.state !== "held" && now.state === "held"
          ? "improved"
          : "redone";
    changes.push({ id: c.id, change, from: was.state, to: now.state, reasons });
  }

  const disclosed: Disclosed[] = [];
  for (const c of ledger.claims) {
    const now = result.claims[c.id] as GuardClaim;
    for (const j of now.result.joins)
      for (const br of j.breaks)
        if (br.from === "hidden" && br.outcome === "survived")
          disclosed.push({
            claim: c.id,
            in: j.in,
            code: j.code,
            kind: br.kind,
            replaces: br.replaces,
            with: br.with,
            doing: br.doing,
          });
  }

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
    testRuns: proof.testRuns,
    ms: Math.round(performance.now() - t0),
    result,
  };
}

const width = (s: string) =>
  [...s].reduce((w, ch) => w + ((ch.codePointAt(0) ?? 0) > 0xff ? 2 : 1), 0);
const pad = (s: string, n: number) => s + " ".repeat(Math.max(1, n - width(s)));

export function formatGuard(r: GuardReport): string {
  const lines: string[] = [];
  if (r.baselineMissing) {
    lines.push("ERROR: baseline is missing (--require-baseline failed closed).", "");
  } else {
    lines.push(
      r.baseline === null
        ? "No baseline found. This run becomes the next baseline."
        : `Confidence delta (baseline: ${r.baseline}${r.base ? `, ledger base: ${r.base}` : ""})`,
      "",
    );
  }
  const w = Math.max(0, ...r.changes.map((c) => width(c.id))) + 2;
  const sign = {
    regressed: "-",
    removed: "-",
    improved: "+",
    redone: "~",
    new: "+",
    unchanged: " ",
  };
  const shown = r.changes.filter((c) => c.change !== "unchanged" && c.change !== "new");
  for (const c of shown) {
    const from = c.from ? MARK[c.from] : "";
    const to = c.to ? MARK[c.to] : "";
    const move =
      c.change === "removed"
        ? `${from} -> removed`
        : c.change === "redone"
          ? `↻ redone -> ${to}`
          : `${from} -> ${to}`;
    lines.push(
      `  ${sign[c.change]} ${pad(c.id, w)}${pad(move, 18)}${c.reasons.length ? "REGRESSION" : ""}`.trimEnd(),
    );
    for (const why of c.reasons) lines.push(`      ${why}`);
  }
  if (shown.length === 0) lines.push("  no changes");
  const added = r.changes.filter((c) => c.change === "new");
  if (added.length) {
    lines.push("", "New claims");
    for (const c of added) lines.push(`  ${pad(c.id, w)}${c.to ? MARK[c.to] : ""}`);
  }
  const waiting = Object.entries(r.result.claims).filter(([, c]) => c.state !== "held");
  if (waiting.length) {
    lines.push("", "Unheld claims (informational)");
    for (const [id, c] of waiting)
      lines.push(`  ${pad(id, w)}${MARK[c.state]}  ${c.result.reason ?? ""}`.trimEnd());
  }
  if (r.ledgerChanged.length) {
    lines.push("", "Ledger files modified in this PR (review required)");
    for (const f of r.ledgerChanged) lines.push(`  ${f}`);
  }
  if (r.disclosed.length) {
    lines.push("", "Disclosed holdout breaks that survived (reproduce locally with `tug prove`)");
    for (const d of r.disclosed)
      lines.push(`  ${pad(d.claim, w)}${d.in}  "${oneLine(d.code)}": ${d.doing} passes`);
  }
  if (!r.result.seeded) lines.push("", "TUG_SEED not set; holdout breaks were skipped.");
  const regressed = r.changes.filter(
    (c) => c.change === "regressed" || c.change === "removed",
  ).length;
  lines.push(
    "",
    r.baselineMissing
      ? "Blocking CI: required baseline is missing."
      : regressed
        ? `${regressed} regression(s). Blocking CI.`
        : "No regressions.",
  );
  return lines.join("\n");
}

export const formatComment = (r: GuardReport) =>
  `### tugtest guard\n\n\`\`\`\n${formatGuard(r)}\n\`\`\`\n`;
