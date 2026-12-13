import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git, project, write } from "./helpers.ts";

setDefaultTimeout(120_000);

const CLI = join(import.meta.dir, "../src/cli.ts");

function tug(cwd: string, env: Record<string, string>, ...args: string[]) {
  const r = Bun.spawnSync(["bun", CLI, ...args], {
    cwd,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

const APP = `export function save(store: { set(k: string, v: number): void }, log: (v: number) => void, v: number) {
  store.set("k", v);
  log(v);
}
`;
const GREET = `export function greet(name: string) {
  return "hi " + name;
}
`;
const APP_TEST = `import { expect, test } from "bun:test";
import { save } from "../src/app.ts";
test("stores the value under k", () => {
  const got: Record<string, number> = {};
  save({ set: (k, v) => { got[k] = v; } }, () => {}, 3);
  expect(got).toEqual({ k: 3 });
});
`;
const LEDGER = `area: app
claims:
  save#stores:
    text: Saving puts the value under k
    source: impl
    seams:
      - in: src/app.ts#save
        code: store.set("k", v);
    tests: [tests/app.test.ts > stores the value under k]
  save#logs:
    text: Saving logs the value
    source: impl
    seams:
      - in: src/app.ts#save
        code: log(v);
    tests: [tests/app.test.ts > stores the value under k]
  greet#hi:
    text: Greets by name
    source: impl
    seams:
      - in: src/greet.ts#greet
        code: return "hi " + name;
    tests: [tests/greet.test.ts > greets]
`;
const FILES = {
  "src/app.ts": APP,
  "src/greet.ts": GREET,
  "tests/app.test.ts": APP_TEST,
  "tests/greet.test.ts": `import { expect, test } from "bun:test";
import { greet } from "../src/greet.ts";
test("greets", () => expect(greet("bob")).toBe("hi bob"));
`,
  "tug/app.yaml": LEDGER,
  ".gitignore": ".tug/\n",
};

const SEED = { TUG_SEED: "test-seed" };

type Guard = {
  ok: boolean;
  changes: { id: string; change: string; from?: string; to?: string; reasons: string[] }[];
  disclosed: { claim: string; doing: string }[];
  result: {
    claims: Record<
      string,
      {
        state: string;
        carried: boolean;
        result: { joins: { breaks: { from: string; outcome: string; runs: number }[] }[] };
      }
    >;
  };
};

const outFile = (root: string) =>
  ({ result: JSON.parse(readFileSync(join(root, ".tug/guard.json"), "utf8")) }) as Pick<
    Guard,
    "result"
  >;

function withBaseline() {
  const root = project(FILES, { commit: true });
  const first = tug(root, SEED, "guard", "--out", ".tug/baseline.json");
  return { root, first };
}

describe("tug guard", () => {
  test("with no baseline, proves everything, passes, and writes the baseline", () => {
    const { root, first } = withBaseline();
    expect(first.code).toBe(0);
    expect(first.out).toContain("No baseline found");
    const saved = JSON.parse(readFileSync(join(root, ".tug/baseline.json"), "utf8"));
    expect(Object.keys(saved.claims).sort()).toEqual([
      "app/greet#hi",
      "app/save#logs",
      "app/save#stores",
    ]);
    expect(saved.seeded).toBe(true);
  });

  test("--require-baseline fails closed when the baseline file is missing", () => {
    const root = project(FILES, { commit: true });
    const r = tug(root, SEED, "guard", "--require-baseline");
    expect(r.code).toBe(1);
    expect(r.out).toContain("baseline is missing");
  });

  test("applies at most two hidden breaks a seam, deterministically for the same seed and code", () => {
    const { root } = withBaseline();
    const a = JSON.parse(readFileSync(join(root, ".tug/baseline.json"), "utf8"));
    const hidden = (g: Guard["result"], id: string) =>
      g.claims[id]?.result.joins.flatMap((j) => j.breaks).filter((b) => b.from === "hidden") ?? [];
    expect(hidden(a, "app/save#stores").length).toBeGreaterThan(0);
    expect(hidden(a, "app/save#stores").length).toBeLessThanOrEqual(2);
    tug(root, SEED, "guard", "--all", "--baseline", ".tug/none.json", "--out", ".tug/again.json");
    const b = JSON.parse(readFileSync(join(root, ".tug/again.json"), "utf8"));
    expect(
      JSON.stringify(hidden(b, "app/save#stores").map((x) => (x as { with?: string }).with)),
    ).toBe(JSON.stringify(hidden(a, "app/save#stores").map((x) => (x as { with?: string }).with)));
  });

  test("hidden breaks are never printed to stdout, only written to --out", () => {
    const root = project(FILES, { commit: true });
    const r = tug(root, SEED, "guard", "--json");
    const hidden = Object.values(outFile(root).result.claims).flatMap((c) =>
      c.result.joins.flatMap((j) => j.breaks).filter((b) => b.from === "hidden"),
    );
    expect(hidden.length).toBeGreaterThan(0);
    expect(r.out).not.toContain('"hidden"');
    expect(r.err).toContain("(hidden break)");
    expect(r.err).not.toContain("undefined  ");
  });

  test("without TUG_SEED, applies no hidden break and says so", () => {
    const root = project(FILES, { commit: true });
    const r = tug(root, {}, "guard", "--json");
    expect(r.err).toContain("TUG_SEED");
    const g = outFile(root);
    const all = Object.values(g.result.claims).flatMap((c) =>
      c.result.joins.flatMap((j) => j.breaks),
    );
    expect(all.some((b) => b.from === "hidden")).toBe(false);
  });

  test("a break the baseline detected that now survives twice is a regression, and stops CI", () => {
    const { root } = withBaseline();
    write(root, {
      "tests/app.test.ts": APP_TEST.replace(
        "expect(got).toEqual({ k: 3 });",
        "expect(got).toBeDefined();",
      ),
    });
    const r = tug(root, SEED, "guard", "--json");
    expect(r.code).toBe(1);
    const g = { ...(JSON.parse(r.out) as Guard), ...outFile(root) };
    expect(g.ok).toBe(false);
    const stores = g.changes.find((c) => c.id === "app/save#stores");
    expect(stores).toMatchObject({ change: "regressed", from: "held" });
    expect(stores?.reasons.join("\n")).toContain("previously detected break survived twice");
    const generated = g.result.claims["app/save#stores"]?.result.joins[0]?.breaks.find(
      (b) => b.from === "generated",
    );
    expect(generated).toMatchObject({ outcome: "survived", runs: 2 });
    const text = tug(root, SEED, "guard");
    expect(text.out).toContain("- app/save#stores");
    expect(text.out).toContain("● -> ◍");
  });

  test("ratchet loophole closed: a held claim degrading to unstable stops CI as a regression", () => {
    const { root } = withBaseline();
    write(root, {
      "tests/app.test.ts": APP_TEST.replace(
        "expect(got).toEqual({ k: 3 });",
        `if (got.k !== 3) {
    const f = Bun.file(".broken-runs");
    const n = (await f.exists()) ? Number(await f.text()) : 0;
    await Bun.write(".broken-runs", String(n + 1));
    if (n % 2 === 1) throw new Error("noticed");
  }`,
      ).replace(
        'test("stores the value under k", () => {',
        'test("stores the value under k", async () => {',
      ),
    });
    const r = tug(root, SEED, "guard", "--json");
    const g = { ...(JSON.parse(r.out) as Guard), ...outFile(root) };
    const b = g.result.claims["app/save#stores"]?.result.joins[0]?.breaks.find(
      (x) => x.from === "generated",
    );
    expect(b?.outcome).toBe("unstable");
    expect(g.changes.find((c) => c.id === "app/save#stores")?.change).toBe("regressed");
    expect(r.code).toBe(1);
  });

  test("ratchet loophole closed: a held claim degrading to timeout stops CI as a regression", () => {
    const { root } = withBaseline();
    write(root, {
      "tests/app.test.ts": APP_TEST.replace(
        "expect(got).toEqual({ k: 3 });",
        "if (got.k !== 3) await new Promise(() => {});",
      )
        .replace(
          'test("stores the value under k", () => {',
          'test("stores the value under k", async () => {',
        )
        .replace(/\n\}\);\n$/, "\n}, 300);\n"),
    });
    const r = tug(root, SEED, "guard", "--json");
    const g = { ...(JSON.parse(r.out) as Guard), ...outFile(root) };
    const b = g.result.claims["app/save#stores"]?.result.joins[0]?.breaks.find(
      (x) => x.from === "generated",
    );
    expect(b?.outcome).toBe("timeout");
    expect(g.changes.find((c) => c.id === "app/save#stores")?.change).toBe("regressed");
    expect(r.code).toBe(1);
  });

  test("a new break on an unchanged seam of a held claim that survives is shown, not a regression", () => {
    const { root } = withBaseline();
    write(root, {
      "tug/app.yaml": LEDGER.replace(
        '        code: store.set("k", v);\n',
        '        code: store.set("k", v);\n        breaks: [\'store.set("k", v); store.set("k", v);\']\n',
      ),
    });
    const r = tug(root, SEED, "guard", "--json");
    const g = { ...(JSON.parse(r.out) as Guard), ...outFile(root) };
    expect(g.result.claims["app/save#stores"]?.state).toBe("survived");
    expect(g.changes.find((c) => c.id === "app/save#stores")?.change).not.toBe("regressed");
    expect(r.code).toBe(0);
  });

  test("a held claim whose seam code changed and whose breaks now survive twice is a regression", () => {
    const { root } = withBaseline();
    write(root, {
      "src/app.ts": APP.replace('store.set("k", v);', 'store.set("k", v * 1);'),
      "tug/app.yaml": LEDGER.replace('code: store.set("k", v);', 'code: store.set("k", v * 1);'),
      "tests/app.test.ts": APP_TEST.replace(
        "expect(got).toEqual({ k: 3 });",
        "expect(got).toBeDefined();",
      ),
    });
    const r = tug(root, SEED, "guard", "--json");
    const g = { ...(JSON.parse(r.out) as Guard), ...outFile(root) };
    expect(g.changes.find((c) => c.id === "app/save#stores")?.change).toBe("regressed");
    const b = g.result.claims["app/save#stores"]?.result.joins[0]?.breaks.find(
      (x) => x.from === "generated",
    );
    expect(b).toMatchObject({ outcome: "survived", runs: 2 });
    expect(r.code).toBe(1);
  });

  test("only claims whose seam or tests changed are proved again; the rest are carried", () => {
    const { root } = withBaseline();
    write(root, { "tests/app.test.ts": `${APP_TEST}\n// touched\n` });
    const g = {
      ...(JSON.parse(tug(root, SEED, "guard", "--json").out) as Guard),
      ...outFile(root),
    };
    expect(g.result.claims["app/greet#hi"]?.carried).toBe(true);
    expect(g.result.claims["app/save#stores"]?.carried).toBe(false);
    expect(g.ok).toBe(true);
  });

  test("a claim that gets held is an improvement and does not stop CI", () => {
    const { root } = withBaseline();
    write(root, {
      "tests/app.test.ts": APP_TEST.replace(
        "() => {}, 3);",
        "(v) => { logged.push(v); }, 3);\n  expect(logged).toEqual([3]);",
      ).replace(
        "const got: Record<string, number> = {};",
        "const got: Record<string, number> = {};\n  const logged: number[] = [];",
      ),
    });
    const r = tug(root, SEED, "guard", "--json");
    const g = JSON.parse(r.out) as Guard;
    const logs = g.changes.find((c) => c.id === "app/save#logs");
    expect(logs?.from).toBe("survived");
    expect(["improved", "redone"]).toContain(logs?.change ?? "");
    expect(r.code).toBe(0);
  });

  test("a claim gone without a reason in retired stops CI; with one, it does not", () => {
    const { root } = withBaseline();
    const without = LEDGER.replace(/ {2}greet#hi:\n(?: {4}.*\n|\s{6}.*\n)+/, "");
    write(root, { "tug/app.yaml": without });
    const r = tug(root, SEED, "guard", "--json");
    expect(r.code).toBe(1);
    const g = JSON.parse(r.out) as Guard;
    expect(g.changes.find((c) => c.id === "app/greet#hi")).toMatchObject({ change: "removed" });
    write(root, {
      "tug/app.yaml": `${without}retired:\n  greet#hi:\n    reason: Greeting was removed\n`,
    });
    expect(tug(root, SEED, "guard").code).toBe(0);
  });

  test("--base also finds claims gone since that commit", () => {
    const root = project(FILES, { commit: true });
    const base = git(root, "rev-parse", "HEAD").trim();
    write(root, {
      "tug/app.yaml": LEDGER.replace(/ {2}greet#hi:\n(?: {4}.*\n|\s{6}.*\n)+/, ""),
    });
    const r = tug(root, SEED, "guard", "--base", base, "--baseline", ".tug/none.json");
    expect(r.code).toBe(1);
    expect(r.out).toContain("app/greet#hi");
    expect(r.out).toContain("retired");
  });

  test("--comment discloses surviving hidden breaks and saves them to .tug/disclosed.json for local prove replay", () => {
    const { root } = withBaseline();
    const r = tug(root, SEED, "guard", "--comment", ".tug/comment.md", "--json");
    const g = JSON.parse(r.out) as Guard;
    expect(existsSync(join(root, ".tug/comment.md"))).toBe(true);
    const md = readFileSync(join(root, ".tug/comment.md"), "utf8");
    expect(md).toContain("tugtest");
    const logs = g.disclosed.find((d) => d.claim === "app/save#logs");
    expect(logs).toBeDefined();
    expect(md).toContain("Disclosed holdout breaks that survived");
    expect(md).toContain(`${logs?.doing ?? "?"} passes`);

    // Disclosed breaks are persisted so `tug prove` replays them locally
    expect(existsSync(join(root, ".tug/disclosed.json"))).toBe(true);
    const replay = tug(root, {}, "prove", "app/save#logs", "--json");
    const parsed = JSON.parse(replay.out) as {
      claims: { joins: { breaks: { from: string; outcome: string }[] }[] }[];
    };
    const disclosedBreaks = parsed.claims[0]?.joins[0]?.breaks.filter(
      (b) => b.from === "disclosed",
    );
    expect(disclosedBreaks?.length).toBeGreaterThan(0);
  });
});
