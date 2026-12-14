import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { parseDuration, parseRunner } from "../../core/args.ts";
import { UsageError } from "../../core/errors.ts";
import type { RunnerOption } from "../../core/types.ts";
import { verifyClaims } from "../../engine/verify.ts";
import { makeCopy } from "../../infra/worktree.ts";
import { captureKey, captureProblem } from "../../ledger/captured.ts";
import { activeLedgerDir, type Claim, loadLedger, parseLedger } from "../../ledger/schema.ts";
import { failed } from "../../runtime/judge.ts";
import { runTests } from "../../runtime/runner.ts";
import { history, searchPlan } from "./history.ts";

type Fix = ReturnType<typeof history>;
type Options = { runner: RunnerOption; timeoutMs: number };

function draft(root: string, h: Fix) {
  const key = captureKey(h.fix, h.target, h.code, h.replacement);
  const ledger = `${activeLedgerDir(root)}/${key.replace("#", "-")}.yaml`;
  const q = JSON.stringify;
  const yaml = `area: defects
claims:
  ${key}:
    text: ${q(h.subject || h.target)}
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
  return { claim, ledger, yaml };
}

async function measure(root: string, claim: Claim, opts: Options, prior?: string) {
  const copy = makeCopy(root);
  const scratch = mkdtempSync(join(tmpdir(), "tug-capture-"));
  try {
    const test = claim.tests[0];
    if (!test || !existsSync(join(copy.root, test.file)))
      throw new UsageError("Selected test was not copied");
    if (prior !== undefined) writeFileSync(join(copy.root, test.file), prior);
    const clean = await runTests(copy.root, claim.tests, { ...opts, scratch, env: {} });
    if (failed(clean) || !clean.cases.length)
      return {
        outcome: "baseline-failed",
        witnesses: [],
        runs: 1,
        note: "Selected tests must run and pass on the fixed code.",
      };
    const proof = await verifyClaims(copy.root, [claim], {
      ...opts,
      includeDisclosed: false,
      recheck: () => true,
    });
    const result = proof.claims[0];
    if (!result) throw new Error("Missing proof result");
    const edit = result.joins[0]?.breaks[0];
    const witnesses =
      edit?.failures?.filter((f) => f.kind === "assertion").map((f) => f.test) ?? [];
    const names = new Set(clean.cases.map((c) => c.path.join(" > ")));
    if (edit?.outcome === "detected" && !witnesses.every((t) => names.has(t)))
      return {
        outcome: "unstable",
        witnesses: [],
        runs: 1 + proof.testRuns,
        note: "A failing test was absent from the clean run.",
      };
    return {
      outcome: edit?.outcome ?? result.state,
      witnesses: edit?.outcome === "detected" ? witnesses : [],
      runs: 1 + proof.testRuns,
      note: edit?.note ?? result.reason,
    };
  } finally {
    copy.remove();
    rmSync(scratch, { recursive: true, force: true });
  }
}

export async function runCaptureCli(root: string, args: string[]) {
  const { values: v } = parseArgs({
    args,
    options: {
      fix: { type: "string", default: "HEAD" },
      target: { type: "string" },
      tests: { type: "string" },
      auto: { type: "boolean" },
      limit: { type: "string" },
      write: { type: "boolean" },
      json: { type: "boolean" },
      runner: { type: "string", default: "auto" },
      timeout: { type: "string", default: "120s" },
    },
  });
  const opts = { runner: parseRunner(v.runner), timeoutMs: parseDuration(v.timeout) };
  const limit = Number(v.limit ?? 4);
  if ((v.limit !== undefined && !v.auto) || !Number.isSafeInteger(limit) || limit < 1)
    throw new UsageError("--limit requires --auto and a positive integer");
  const plan = v.auto ? searchPlan(root, v.fix, limit, v.target, v.tests) : undefined;
  const attempts = [];
  for (const item of plan?.items ?? []) {
    if (!v.json)
      console.error(`[${attempts.length + 1}/${plan?.items.length}] ${item.target} · ${item.test}`);
    const measured = await evaluate(root, item, opts, true);
    attempts.push({ item, measured });
  }
  const winners = attempts.filter((a) => a.measured.ok);
  const search = plan
    ? {
        total: plan.total,
        truncated: plan.total > attempts.length,
        attempts: attempts.map(({ item, measured: m }) => ({
          target: item.target,
          tests: item.test,
          before: m.before,
          after: m.now.outcome,
          verified: m.ok,
          improved: m.ok && m.before === "survived",
          notes: [m.now.note, m.previous?.note].filter(Boolean),
          witnesses: m.now.witnesses,
          testRuns: m.testRuns,
        })),
      }
    : undefined;
  const runs = attempts.reduce((sum, a) => sum + a.measured.testRuns, 0);
  if (search && plan) {
    if (!v.json)
      for (const row of search.attempts) {
        console.log(
          `${row.verified ? "verified" : "unconfirmed"}  --target ${row.target} --tests ${row.tests}  ${row.before} -> ${row.after}`,
        );
        for (const witness of row.witnesses) console.log(`  assertion: ${witness}`);
        for (const note of row.notes) console.log(`  ${note}`);
      }
    if (search.truncated || winners.length !== 1) {
      const status = search.truncated ? "incomplete" : winners.length ? "ambiguous" : "unconfirmed";
      if (v.json)
        console.log(
          JSON.stringify(
            {
              version: 1,
              fix: plan.fix,
              ok: false,
              status,
              search,
              written: false,
              testRuns: runs,
            },
            null,
            2,
          ),
        );
      else
        console.log(
          `${status} · checked ${attempts.length}/${plan.total} pairs. No ledger written. Narrow with --target and --tests${search.truncated ? " or raise --limit" : ""}.`,
        );
      return 1;
    }
  }
  const h = winners[0]?.item ?? history(root, v.fix, v.target, v.tests);
  const { claim, ledger, yaml } = draft(root, h);
  const path = join(root, ledger);
  if (v.write) {
    if (lstatSync(dirname(path), { throwIfNoEntry: false })?.isSymbolicLink())
      throw new UsageError("Ledger directory must not be a symlink");
    const existing = await loadLedger(root);
    if (
      existsSync(path) ||
      existing.claims.some((c) => c.id === claim.id) ||
      existing.retired.some((c) => c.id === claim.id)
    )
      throw new UsageError(`Refusing to overwrite ${ledger}`);
  }
  const { previous, now, before, ok, testRuns } =
    winners[0]?.measured ?? (await evaluate(root, h, opts, false));
  const written = ok && !!v.write;
  if (written) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, yaml, { flag: "wx" });
  }
  const report = {
    version: 1,
    ok,
    status: ok ? "verified" : "unconfirmed",
    fix: h.fix,
    parent: h.parent,
    target: h.target,
    tests: h.test,
    before,
    improved: ok && before === "survived",
    after: now.outcome,
    witnesses: now.witnesses,
    parentWitnesses: previous?.witnesses ?? [],
    notes: [
      previous?.note && `Parent tests: ${previous.note}`,
      now.note && `Fix tests: ${now.note}`,
    ].filter(Boolean),
    testRuns: search ? runs : testRuns,
    ...(search ? { search } : {}),
    claim: claim.id,
    ledger,
    written,
    ...(ok ? { yaml } : {}),
  };
  if (v.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(
      `${report.status}  ${h.target}  (${h.fix.slice(0, 12)})\n${h.test} · parent tests: ${before} · fix tests: ${now.outcome}`,
    );
    if (report.improved)
      console.log(
        "  The parent tests passed twice with the old code. The fix tests caught it twice.",
      );
    else if (before === "detected") console.log("  The parent tests already caught this edit.");
    if (!ok)
      console.log(
        "  No ledger written. Check the baseline and isolate a change that fails an assertion.",
      );
    for (const witness of now.witnesses) console.log(`  assertion: ${witness}`);
    for (const note of report.notes) console.log(note);
    if (ok)
      console.log(
        written
          ? `Wrote ${ledger}\nRun tug check && tug prove ${claim.id}`
          : `\nPreview · add --write to save ${ledger}\n${yaml}`,
      );
  }
  return ok ? 0 : 1;
}

async function evaluate(root: string, h: Fix, opts: Options, auto: boolean) {
  const { claim } = draft(root, h);
  const now = await measure(root, claim, opts);
  const skip = auto && now.outcome !== "detected";
  const previous =
    h.oldTest === undefined || skip ? undefined : await measure(root, claim, opts, h.oldTest);
  const before = previous?.outcome ?? (skip ? "skipped" : "absent");
  const ok =
    now.outcome === "detected" && ["absent", "survived", "detected", "unreached"].includes(before);
  return { previous, now, before, ok, testRuns: (previous?.runs ?? 0) + now.runs };
}
