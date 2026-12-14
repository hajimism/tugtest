// Pure per-claim ratchet comparison and disclosed-break extraction for `tug guard` (zero I/O).
import { oneLine } from "../../core/text.ts";
import type {
  BreakResult,
  ClaimResult,
  ClaimState,
  DisclosedBreak,
  JoinResult,
} from "../../core/types.ts";
import { captureProblem, isCaptured } from "../../ledger/captured.ts";
import type { Claim, Retired } from "../../ledger/schema.ts";

export type GuardClaim = {
  state: ClaimState;
  /** True when this run took the claim from the baseline instead of proving it. */
  carried: boolean;
  verifiedAt?: string;
  inputs?: string;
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

type Change = {
  id: string;
  change: "regressed" | "improved" | "redone" | "new" | "removed" | "unchanged";
  from?: ClaimState;
  to?: ClaimState;
  reasons: string[];
  replay?: {
    target: string;
    tests: string[];
    outcome: BreakResult["outcome"] | "mismatch" | "unavailable";
    previousWitnesses: string[];
  };
};

type Disclosed = DisclosedBreak;

export type GuardReport = {
  version: 1;
  ok: boolean;
  /** The baseline file read, or null when there was none. */
  baseline: string | null;
  baselineMissing?: boolean;
  base?: string;
  ledgerChanged: string[];
  changes: Change[];
  adapted: { id: string; mode: "structural" | "template" }[];
  witnessLosses: { id: string; lost: string[]; current: string[] }[];
  disclosed: Disclosed[];
  reuse: { verified: number; reused: number; oldest?: string; reasons: Record<string, number> };
  testRuns: number;
  ms: number;
  result: GuardFile;
};

const joinKey = (j: Pick<JoinResult, "in" | "code" | "symbolHash">): string =>
  [j.in, j.code, j.symbolHash].join("\0");

export const breakKey = (j: Pick<JoinResult, "in" | "code">, b: BreakResult): string =>
  [j.in, j.code, b.from, b.kind, b.replaces, b.with].join("\0");

type BaselineIndex = {
  detectedBefore: Set<string>;
  hadBefore: Set<string>;
  joinsBefore: Set<string>;
  losesHold: (id: string, j: JoinResult, br: BreakResult) => boolean;
};

export function indexBaseline(before: Record<string, GuardClaim>): BaselineIndex {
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
  return { detectedBefore, hadBefore, joinsBefore, losesHold };
}

export function computeChanges(params: {
  claims: Claim[];
  retired: Retired[];
  before: Record<string, GuardClaim>;
  after: Record<string, GuardClaim>;
  goneIds: Set<string>;
  index: BaselineIndex;
}): Change[] {
  const changes: Change[] = [];
  const retired = new Map(params.retired.map((r) => [r.id, r]));

  for (const id of [...params.goneIds].sort()) {
    const r = retired.get(id);
    if (r?.reason === undefined)
      changes.push({
        id,
        change: "removed",
        ...(params.before[id] ? { from: params.before[id].state } : {}),
        reasons: ["claim removed without a reason in `retired`"],
      });
  }

  for (const c of params.claims) {
    const now = params.after[c.id] as GuardClaim;
    const was = params.before[c.id];
    if (isCaptured(c.id)) {
      const mismatch = captureProblem(c);
      const edit = now.result.joins.flatMap((j) => j.breaks).find((b) => b.from === "ledger");
      if (mismatch || edit?.outcome !== "detected") {
        const label =
          edit?.outcome === "survived" && !mismatch
            ? "historical regression"
            : "cannot replay or confirm historical defect";
        const reason =
          mismatch?.message ?? edit?.note ?? now.result.reason ?? edit?.outcome ?? now.state;
        changes.push({
          id: c.id,
          change: "regressed",
          ...(was ? { from: was.state } : {}),
          to: now.state,
          replay: {
            target: c.seams[0]?.in ?? "",
            tests: c.tests.map((t) => t.raw),
            outcome: mismatch ? "mismatch" : (edit?.outcome ?? "unavailable"),
            previousWitnesses: [...(assertionNames(was) ?? [])].sort(),
          },
          reasons: [`${label} ${c.source ?? c.id} · ${c.text ?? c.id} · ${reason}`],
        });
        continue;
      }
    }
    if (was === undefined) {
      changes.push({ id: c.id, change: "new", to: now.state, reasons: [] });
      continue;
    }
    const reasons: string[] = [];
    for (const j of now.result.joins)
      for (const br of j.breaks)
        if (
          br.outcome === "survived" &&
          params.index.detectedBefore.has(`${c.id}\0${breakKey(j, br)}`)
        )
          reasons.push(
            `previously detected break survived twice: ${j.in} "${oneLine(j.code)}" (${br.doing})`,
          );

    if (was.state === "held" && !now.carried) {
      for (const j of now.result.joins)
        if (!j.reached)
          reasons.push(`previously held claim lost reach: ${j.in} is no longer reached`);
      for (const j of now.result.joins)
        for (const br of j.breaks)
          if (
            br.outcome === "survived" &&
            !params.index.detectedBefore.has(`${c.id}\0${breakKey(j, br)}`) &&
            params.index.losesHold(c.id, j, br)
          )
            reasons.push(
              `previously held claim lost hold: ${j.in} "${oneLine(j.code)}" (${br.doing})`,
            );
      // Degradation to undetermined (flake, timeout, slow, broken test): close the ratchet loophole.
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
  return changes;
}

export function extractDisclosed(claims: Claim[], after: Record<string, GuardClaim>): Disclosed[] {
  const disclosed: Disclosed[] = [];
  for (const c of claims) {
    const now = after[c.id] as GuardClaim;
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
  return disclosed;
}

// A rename can look like a lost assertion. Report it for review without
// treating a test name as a permanent contract. Never inspect holdouts here.
function assertionNames(claim: GuardClaim | undefined) {
  const edit = claim?.result.joins.flatMap((j) => j.breaks).find((b) => b.from === "ledger");
  if (edit?.outcome !== "detected") return;
  return new Set(edit.failures?.filter((f) => f.kind === "assertion").map((f) => f.test));
}
export function witnessLosses(
  before: GuardFile["claims"],
  after: GuardFile["claims"],
): GuardReport["witnessLosses"] {
  const losses: GuardReport["witnessLosses"] = [];
  for (const [id, c] of Object.entries(after)) {
    if (!isCaptured(id) || c.carried) continue;
    const prior = assertionNames(before[id]),
      current = assertionNames(c);
    if (!prior?.size || !current?.size) continue;
    const lost = [...prior].filter((name) => !current.has(name)).sort();
    if (lost.length) losses.push({ id, lost, current: [...current].sort() });
  }
  return losses;
}
