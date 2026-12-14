import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { project } from "./helpers.ts";

const ACTION_PATH = join(import.meta.dir, "../action.yml");

describe("GitHub Action (action.yml)", () => {
  test("is a valid composite action wiring tug audit, baseline cache, tug guard, and PR comments", () => {
    const raw = readFileSync(ACTION_PATH, "utf8");
    const doc = Bun.YAML.parse(raw) as {
      name: string;
      description: string;
      inputs: Record<string, { description: string; default?: string }>;
      outputs: Record<string, { description: string }>;
      runs: {
        using: string;
        steps: {
          name?: string;
          uses?: string;
          run?: string;
          env?: Record<string, string>;
        }[];
      };
    };

    expect(doc.name).toContain("tugtest");
    expect(doc.runs.using).toBe("composite");
    expect(Object.keys(doc.inputs)).toEqual(
      expect.arrayContaining([
        "base",
        "seed",
        "baseline",
        "require-baseline",
        "incremental-context",
        "runner",
        "jobs",
        "audit",
        "guard",
        "comment",
      ]),
    );
    expect(Object.keys(doc.outputs)).toEqual(
      expect.arrayContaining(["audit-ok", "guard-ok", "comment-file"]),
    );

    const joined = doc.runs.steps.map((s) => `${s.uses ?? ""} ${s.run ?? ""}`).join("\n");
    expect(joined).toContain("oven-sh/setup-bun");
    expect(joined).toContain("actions/cache");
    expect(joined).toContain("audit");
    expect(joined).toContain("guard");
    expect(joined).toContain("--incremental");
    expect(doc.inputs["incremental-context"]?.default).toBe("");
    expect(joined).toContain("tugtest-guard");
    // Secret seed must be passed via env, never interpolated directly into shell run scripts.
    const guardStep = doc.runs.steps.find((s) => s.env?.TUG_SEED !== undefined);
    expect(guardStep?.env?.TUG_SEED).toContain("inputs.seed");
    expect(guardStep?.env?.TUG_PROMOTE).toContain("github.event.repository.default_branch");
  });
});

test("action distinguishes audit-only onboarding from losing the last ledger", () => {
  const doc = Bun.YAML.parse(readFileSync(ACTION_PATH, "utf8")) as {
    runs: { steps: { id: string; run: string }[] };
  };
  const script = doc.runs.steps.find((s) => s.id === "guard")?.run ?? "";
  function execute(root: string, required = false) {
    const args: Record<string, string> = {
      "steps.ref.outputs.base": "HEAD",
      "inputs.require-baseline": String(required),
      "inputs.baseline": ".tug/baseline.json",
      "github.action_path": join(import.meta.dir, ".."),
      "inputs.runner": "auto",
      "inputs.jobs": "1",
    };
    const bash = script.replace(/\$\{\{ (.*?) \}\}/g, (_, k) => args[k] ?? "");
    return Bun.spawnSync(["bash", "-eo", "pipefail", "-c", bash], {
      cwd: root,
      env: { ...process.env, GITHUB_OUTPUT: join(root, "outputs"), TUG_BASE: "HEAD" },
    }).exitCode;
  }
  const empty = project({ "README.md": "hello" }, { commit: true });
  expect(execute(empty)).toBe(0);
  const deleted = project({ "tug/app.yaml": "area: app" }, { commit: true });
  rmSync(join(deleted, "tug/app.yaml"));
  expect(execute(deleted)).not.toBe(0);
  expect(execute(empty, true)).not.toBe(0);
});
