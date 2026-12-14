import { existsSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { UsageError } from "../../core/errors.ts";
import { captureKey, captureProblem } from "../../ledger/captured.ts";
import { activeLedgerDir, loadLedger, parseLedger } from "../../ledger/schema.ts";
import type { history } from "./history.ts";

type Fix = ReturnType<typeof history>;
export function draft(root: string, h: Fix, split = false) {
  const key = captureKey(h.fix, h.target, h.code, h.replacement);
  const ledger = `${activeLedgerDir(root)}/${key.replace("#", "-")}.yaml`;
  const q = JSON.stringify;
  const entry = `  ${key}:
    text: ${q(split ? `${h.subject || h.target} · ${h.code} → ${h.replacement}` : h.subject || h.target)}
    source: defect ${h.fix}
    seams:
      - in: ${q(h.target)}
        code: ${q(h.code)}
        generate: false
        breaks:
          - ${q(h.replacement)}
    tests:
      - ${q(h.test)}
`;
  const yaml = `area: defects\nclaims:\n${entry}`;
  const parsed = parseLedger(yaml, ledger);
  const claim = parsed.claims[0];
  if (
    !claim ||
    captureProblem(claim) ||
    parsed.problems.length ||
    claim.seams[0]?.breaks[0] !== h.replacement ||
    claim.seams[0]?.code !== h.code
  )
    throw new UsageError("Cannot encode the inverse in a ledger");
  return { claim, ledger, yaml, entry };
}

export async function ensureNew(root: string, ledger: string, ids: string[]) {
  const path = join(root, ledger);

  if (lstatSync(dirname(path), { throwIfNoEntry: false })?.isSymbolicLink())
    throw new UsageError("Ledger directory must not be a symlink");
  const existing = await loadLedger(root);
  if (
    existsSync(path) ||
    existing.claims.some((c) => ids.includes(c.id)) ||
    existing.retired.some((c) => ids.includes(c.id))
  )
    throw new UsageError(`Refusing to overwrite ${ledger}`);
}
export function save(root: string, ledger: string, yaml: string) {
  const path = join(root, ledger);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, yaml, { flag: "wx" });
}
type Measurement = {
  before: string;
  ok: boolean;
  testRuns: number;
  now: { outcome: string; witnesses: string[]; note?: string | undefined };
  previous?: { witnesses: string[]; note?: string | undefined } | undefined;
};
export async function runSplit(
  root: string,
  h: Fix,
  limit: number,
  write: boolean,
  json: boolean,
  evaluate: (item: Fix) => Promise<Measurement>,
) {
  const splitCount = h.parts.length;
  if (!splitCount)
    throw new UsageError(
      "Cannot isolate at least two unique, disjoint operator or literal edits that reconstruct the parent function. Review the combined preview or separate the fix.",
    );
  const base = {
    version: 1,
    fix: h.fix,
    parent: h.parent,
    target: h.target,
    tests: h.test,
    splitCount,
  };
  if (splitCount > limit) {
    if (json)
      console.log(
        JSON.stringify({
          ...base,
          ok: false,
          status: "incomplete",
          written: false,
          testRuns: 0,
          edits: [],
        }),
      );
    else
      console.log(
        `Found ${splitCount} edits. No tests run or ledger written. Retry with --limit ${splitCount}.`,
      );
    return 1;
  }
  const items = h.parts.map((part) => {
    const item = { ...h, ...part };
    return { item, ...draft(root, item, true) };
  });
  const ledger = items[0]?.ledger;
  if (!ledger) throw new UsageError("No split edits");
  if (write)
    await ensureNew(
      root,
      ledger,
      items.map((x) => x.claim.id),
    );
  const edits = [];
  for (const { item, claim } of items) {
    const { ok, now, before, previous, testRuns } = await evaluate(item);
    edits.push({
      claim: claim.id,
      code: item.code,
      replacement: item.replacement,
      verified: ok,
      improved: ok && before === "survived",
      before,
      after: now.outcome,
      witnesses: now.witnesses,
      parentWitnesses: previous?.witnesses ?? [],
      notes: [previous?.note, now.note].filter(Boolean),
      testRuns,
    });
  }
  const ok = edits.every((e) => e.verified);
  const yaml = `area: defects\nclaims:\n${items.map((x) => x.entry).join("")}`;
  const written = ok && write;
  if (written) save(root, ledger, yaml);
  const status = ok ? "verified" : "unconfirmed";
  if (json)
    console.log(
      JSON.stringify(
        {
          ...base,
          ok,
          status,
          improved: edits.every((e) => e.improved),
          edits,
          ledger,
          written,
          testRuns: edits.reduce((sum, e) => sum + e.testRuns, 0),
          ...(ok ? { yaml } : {}),
        },
        null,
        2,
      ),
    );
  else {
    console.log(`${status} · ${h.target} · ${splitCount} edits tested separately`);
    for (const e of edits) {
      console.log(`  ${e.code} → ${e.replacement} · ${e.before} → ${e.after}`);
      for (const name of e.witnesses) console.log(`    assertion: ${name}`);
      if (!e.verified) for (const note of e.notes) console.log(`    ${note}`);
    }
    console.log(
      !ok
        ? "No ledger written. Inspect the missed edit and rerun after updating the fix."
        : written
          ? `Wrote ${ledger}\nRun tug check && tug guard --all`
          : `Preview · add --write to save ${ledger}\n${yaml}`,
    );
  }
  return ok ? 0 : 1;
}
