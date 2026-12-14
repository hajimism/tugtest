// Seam resolution, probe placement, and break-job planning for the verification engine.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { locateCaptured } from "../ast/anchor.ts";
import { generateBreaks, ledgerBreak, validity } from "../ast/breaks.ts";
import { generateOrderBreaks, locateOrder } from "../ast/order.ts";
import { placeProbes, type SinkTarget } from "../ast/probe.ts";
import { applyEdit } from "../ast/script.ts";
import { findSymbol, locateCode, parseSource } from "../ast/source.ts";
import { sha256 } from "../core/hash.ts";
import type {
  Break,
  BreakKind,
  BreakResult,
  ClaimResult,
  DisclosedBreak,
  JoinResult,
  JoinState,
  Span,
  TestRef,
} from "../core/types.ts";
import { isCaptured } from "../ledger/captured.ts";
import type { Claim, Seam } from "../ledger/schema.ts";

export type ResolvedSeam = {
  adapted?: "structural" | "template";
  seam: Seam;
  code: string;
  loc: Span;
  symbolLoc: Span;
  symbolText: string;
  probe: number;
};

type BreakJob = {
  claim: Claim;
  tests: TestRef[];
  baseMs: number;
  resolved: ResolvedSeam;
  jr: JoinResult;
  br: BreakResult;
  outText: string;
  origText: string;
};

export type ExtraBreaksFn = (
  claim: Claim,
  seam: Seam,
  text: string,
  loc: Span,
  symbolLoc: Span,
) => Break[];

export function resolveSeam(
  root: string,
  j: Seam,
  claimId: string,
): Omit<ResolvedSeam, "probe"> | string {
  let text: string;
  try {
    text = readFileSync(join(root, j.file), "utf8");
  } catch {
    return `${j.in}: file not found (run \`tug check\`)`;
  }
  const s = findSymbol(parseSource(j.file, text), j.symbol);
  if (!s.ok) return `${j.in}: symbol missing or ambiguous (run \`tug check\`)`;
  if (isCaptured(claimId) && (!s.symbol.fn || s.symbol.path !== j.symbol))
    return `${j.in}: historical function changed owner or kind (run tug check)`;
  const symbolLoc: Span = { start: s.symbol.start, end: s.symbol.end };
  const symbolText = text.slice(s.symbol.start, s.symbol.end);

  if (j.code !== undefined) {
    const loc = isCaptured(claimId)
      ? locateCaptured(j.file, text, s.symbol, j.code, j.breaks[0])
      : locateCode(text, s.symbol, j.code);
    if (!loc.ok) return `${j.in}: seam code missing or not unique (run \`tug check\`)`;
    const seam =
      "replacement" in loc && typeof loc.replacement === "string"
        ? { ...j, breaks: [loc.replacement] }
        : j;
    const adapted =
      seam !== j
        ? "template"
        : text.slice(loc.start, loc.end) !== j.code
          ? "structural"
          : undefined;
    return { seam, code: j.code, loc, symbolLoc, symbolText, ...(adapted ? { adapted } : {}) };
  }
  if (j.order !== undefined) {
    const ord = locateOrder(j.file, text, symbolLoc, j.order);
    if (!ord.ok) return `${j.in}: call "${ord.missing}" not found in declared order`;
    const first = ord.spans[0] as Span;
    return { seam: j, code: `order:${j.order.join("->")}`, loc: first, symbolLoc, symbolText };
  }
  return `${j.in}: seam needs code or order`;
}

export function buildProbedFiles(
  original: Map<string, string>,
  resolved: Map<string, ResolvedSeam[]>,
  results: Map<string, ClaimResult>,
  target: SinkTarget,
): Map<string, string> {
  const probed = new Map<string, string>();
  for (;;) {
    probed.clear();
    let retry = false;
    for (const [file, text] of original) {
      const here = [...resolved.values()].flat().filter((r) => r.seam.file === file);
      const p = placeProbes(
        file,
        text,
        here.map((r) => ({ id: r.probe, loc: r.loc })),
        target,
      );
      if (p.ok) {
        probed.set(file, p.text);
        continue;
      }
      const [id] = [...resolved].find(([, rs]) => rs.some((r) => r.probe === p.id)) ?? [];
      if (id === undefined) throw new Error(p.error);
      (results.get(id) as ClaimResult).reason = `cannot place probe: ${p.error}`;
      resolved.delete(id);
      retry = true;
      break;
    }
    if (!retry) break;
  }
  return probed;
}

export function planBreakJobs(params: {
  claims: Claim[];
  resolved: Map<string, ResolvedSeam[]>;
  results: Map<string, ClaimResult>;
  original: Map<string, string>;
  reached: Map<number, Set<"file" | "http">>;
  baseline: Map<string, number>;
  effectiveTests: Map<string, TestRef[]>;
  disclosedAll: DisclosedBreak[];
  extraBreaks?: ExtraBreaksFn;
}): BreakJob[] {
  const jobs: BreakJob[] = [];
  for (const c of params.claims) {
    const rs = params.resolved.get(c.id);
    if (rs === undefined) continue;
    const res = params.results.get(c.id) as ClaimResult;
    const baseMs = params.baseline.get(c.id) ?? 0;
    const claimTests = params.effectiveTests.get(c.id) ?? c.tests;
    for (const x of rs) {
      const text = params.original.get(x.seam.file) as string;
      const via = params.reached.get(x.probe) ?? new Set();
      const jr: JoinResult = {
        in: x.seam.in,
        ...(x.adapted ? { adapted: x.adapted } : {}),
        code: x.code,
        symbolHash: sha256(x.symbolText),
        reached: via.size > 0,
        via: [...via].sort(),
        state: "unreached",
        breaks: [],
      };
      res.joins.push(jr);
      if (!jr.reached) continue;

      const generated: Break[] = [];
      if (x.seam.generate) {
        if (x.seam.code !== undefined)
          generated.push(...generateBreaks(x.seam.file, text, x.loc, { excludeArid: false }));
        if (x.seam.order !== undefined)
          generated.push(...generateOrderBreaks(x.seam.file, text, x.symbolLoc, x.seam.order));
      }

      const disclosedHere: Break[] = [];
      for (const d of params.disclosedAll) {
        if (d.claim !== c.id || d.in !== x.seam.in || d.code !== x.code) continue;
        const idx = text.indexOf(d.replaces, x.loc.start);
        if (idx >= x.loc.start && idx + d.replaces.length <= x.loc.end) {
          disclosedHere.push({
            kind: d.kind as BreakKind,
            edit: { start: idx, end: idx + d.replaces.length, text: d.with },
            site: x.loc,
            doing: d.doing,
          });
        }
      }

      const all: (Break & { from: BreakResult["from"] })[] = [
        ...generated.map((b) => ({ ...b, from: "generated" as const })),
        ...x.seam.breaks.map((b) => ({ ...ledgerBreak(x.loc, b), from: "ledger" as const })),
        ...disclosedHere.map((b) => ({ ...b, from: "disclosed" as const })),
        ...(params.extraBreaks?.(c, x.seam, text, x.loc, x.symbolLoc) ?? []).map((b) => ({
          ...b,
          from: "hidden" as const,
        })),
      ];

      const seen = new Set<string>();
      for (const b of all) {
        const outText = applyEdit(text, b.edit);
        if (seen.has(outText)) continue;
        seen.add(outText);
        const br: BreakResult = {
          kind: b.kind,
          replaces: text.slice(b.edit.start, b.edit.end),
          with: b.edit.text,
          from: b.from,
          doing: b.doing,
          outcome: "invalid",
          ms: 0,
          runs: 0,
        };
        jr.breaks.push(br);
        const bad = validity(x.seam.file, text, b.edit);
        if (bad !== undefined) {
          br.note = bad;
          continue;
        }
        jobs.push({
          claim: c,
          tests: claimTests,
          baseMs,
          resolved: x,
          jr,
          br,
          outText,
          origText: text,
        });
      }
    }
  }
  return jobs;
}

const RANK: Record<JoinState, number> = { held: 0, undetermined: 1, survived: 2, unreached: 3 };

export function finalizeClaimStates(
  claims: Claim[],
  resolved: Map<string, ResolvedSeam[]>,
  results: Map<string, ClaimResult>,
): void {
  for (const c of claims) {
    if (!resolved.has(c.id)) continue;
    const res = results.get(c.id) as ClaimResult;
    for (const jr of res.joins) {
      if (!jr.reached) {
        jr.state = "unreached";
        continue;
      }
      const valid = jr.breaks.filter((b) => b.outcome !== "invalid");
      if (valid.some((b) => b.outcome === "survived")) jr.state = "survived";
      else if (valid.length > 0 && valid.every((b) => b.outcome === "detected")) jr.state = "held";
      else jr.state = "undetermined";
    }
    res.state = res.joins.reduce<JoinState>(
      (a, j) => (RANK[j.state] > RANK[a] ? j.state : a),
      "held",
    );
    if (res.state === "undetermined" && res.reason === undefined) {
      const j = res.joins.find((x) => x.state === "undetermined");
      res.reason = j?.breaks.some((b) => b.outcome !== "invalid")
        ? (j.breaks.find((b) => b.outcome !== "invalid" && b.outcome !== "detected" && b.note)
            ?.note ?? "some breaks could not be confirmed")
        : "no valid breaks generated";
    }
  }
}
