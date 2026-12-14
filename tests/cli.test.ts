import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import pkg from "../package.json";

const CLI = join(import.meta.dir, "../src/cli.ts");

function tug(...args: string[]) {
  const r = Bun.spawnSync(["bun", CLI, ...args], { stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

const SUBCOMMANDS = [
  "audit",
  "find",
  "capture",
  "prove",
  "guard",
  "ask",
  "decide",
  "check",
  "guide",
  "help",
] as const;

describe("tug CLI & AgentDX", () => {
  test("--version and -V print the package version", () => {
    for (const flag of ["--version", "-V"]) {
      const r = tug(flag);
      expect(r.code).toBe(0);
      expect(r.out.trim()).toBe(pkg.version);
    }
  });

  test("--help, -h, and help print usage with workflow, exit codes, and commands", () => {
    for (const args of [["--help"], ["-h"], ["help"]]) {
      const r = tug(...args);
      expect(r.code).toBe(0);
      expect(r.out).toContain("Usage: tug <command>");
      expect(r.out).toContain("Workflow:");
      expect(r.out).toContain("Exit codes:");
      expect(r.out).toContain("audit");
      expect(r.out).toContain("find");
      expect(r.out).toContain("prove");
      expect(r.out).toContain("guard");
      expect(r.out).toContain("ask");
      expect(r.out).toContain("decide");
      expect(r.out).toContain("check");
      expect(r.out).toContain("guide");
      expect(r.out).not.toContain("mcp");
    }
  });

  test("every subcommand supports --help, -h, and `tug help <cmd>` with exit 0", () => {
    for (const cmd of SUBCOMMANDS) {
      for (const args of [
        [cmd, "--help"],
        [cmd, "-h"],
        ["help", cmd],
      ]) {
        const r = tug(...args);
        expect(r.code).toBe(0);
        expect(r.err).toBe("");
        expect(r.out).toContain(`Usage: tug ${cmd}`);
        expect(r.out).toContain("Examples:");
        expect(r.out).toContain("Exit codes:");
      }
    }
  });

  test("tug help --json returns machine-readable CLI schema v1", () => {
    const r = tug("help", "--json");
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    const doc = JSON.parse(r.out) as {
      version: number;
      name: string;
      cliVersion: string;
      exitCodes: Record<string, string>;
      workflow: { step: number; command: string; purpose: string }[];
      commands: Record<
        string,
        {
          usage: string;
          summary: string;
          examples: string[];
          options: { flag: string; description: string }[];
        }
      >;
    };
    expect(doc.version).toBe(1);
    expect(doc.name).toBe("tug");
    expect(doc.cliVersion).toBe(pkg.version);
    expect(doc.exitCodes["0"]).toContain("passed");
    expect(doc.exitCodes["2"]).toContain("usage");
    expect(doc.workflow.length).toBeGreaterThanOrEqual(4);
    for (const cmd of SUBCOMMANDS) {
      expect(doc.commands[cmd]?.usage).toContain(`tug ${cmd}`);
      expect((doc.commands[cmd]?.examples.length ?? 0) > 0).toBe(true);
    }
  });

  test("with no command, prints the usage on stderr and exits 2", () => {
    const r = tug();
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(r.err).toContain("Usage: tug <command>");
  });

  test("an unknown command suggests the closest command and exits 2", () => {
    const r = tug("prov");
    expect(r.code).toBe(2);
    expect(r.err).toContain('tug: unknown command "prov"');
    expect(r.err).toContain("Did you mean `tug prove`?");
  });

  test("errors under --json emit structured JSON v1 error envelope on stdout", () => {
    const badTarget = tug("find", "not-a-target", "--json");
    expect(badTarget.code).toBe(2);
    const errDoc = JSON.parse(badTarget.out) as {
      version: number;
      ok: boolean;
      error: { code: string; command: string; message: string; hint: string };
    };
    expect(errDoc.version).toBe(1);
    expect(errDoc.ok).toBe(false);
    expect(errDoc.error.code).toBe("USAGE_ERROR");
    expect(errDoc.error.command).toBe("find");
    expect(errDoc.error.message).toContain("<file>#<symbol>");
    expect(errDoc.error.hint).toContain("tug find --help");

    const unknownCmd = tug("prov", "--json");
    expect(unknownCmd.code).toBe(2);
    const unknownDoc = JSON.parse(unknownCmd.out) as {
      version: number;
      ok: boolean;
      error: { code: string; message: string; hint: string };
    };
    expect(unknownDoc.version).toBe(1);
    expect(unknownDoc.ok).toBe(false);
    expect(unknownDoc.error.code).toBe("UNKNOWN_COMMAND");
    expect(unknownDoc.error.hint).toContain("tug prove");
  });

  test("tug guide outputs AGENTS.md, SKILL.md, and JSON onboarding guides", () => {
    const agents = tug("guide");
    expect(agents.code).toBe(0);
    expect(agents.out).toContain("tug audit");
    expect(agents.out).toContain("tug find --diff");
    expect(agents.out).toContain("tug prove");
    expect(agents.out).toContain("tug guard");

    const skill = tug("guide", "--format", "skill");
    expect(skill.code).toBe(0);
    expect(skill.out.startsWith("---\nname: tugtest\ndescription:")).toBe(true);
    expect(skill.out).toContain("# tugtest");
    expect(skill.out).toContain("tug audit --diff");

    const json = tug("guide", "--json");
    expect(json.code).toBe(0);
    const doc = JSON.parse(json.out) as {
      version: number;
      workflow: unknown[];
      rules: string[];
    };
    expect(doc.version).toBe(1);
    expect(doc.workflow.length).toBeGreaterThanOrEqual(4);
    expect(doc.rules.length).toBeGreaterThanOrEqual(3);
  });
});

describe("command discovery", () => {
  test("group every command once and share task routes with the generated guide", () => {
    const schema = JSON.parse(tug("help", "--json").out);
    const guide = JSON.parse(tug("guide", "--json").out);
    expect(schema.groups.flatMap((g: { commands: string[] }) => g.commands).sort()).toEqual(
      [...SUBCOMMANDS].sort(),
    );
    expect(schema.workflow).toEqual(guide.workflow);
    expect(schema.workflow[0].command).toContain("tug capture");
    const top = tug("--help").out;
    for (const group of schema.groups) expect(top).toContain(group.title);
    expect(tug("guide").out).toContain(schema.workflow[0].command);
  });
  test("machine help supports the same entry points as text help", () => {
    const full = JSON.parse(tug("help", "--json").out);
    expect(JSON.parse(tug("--help", "--json").out)).toEqual(full);
    for (const cmd of SUBCOMMANDS) {
      const named = JSON.parse(tug("help", cmd, "--json").out);
      expect(named.commands).toEqual({ [cmd]: full.commands[cmd] });
      expect(JSON.parse(tug(cmd, "-h", "--json").out)).toEqual(named);
    }
    for (const args of [
      ["help", "bogus"],
      ["help", "guard", "find"],
      ["decide", "a", "spec", "extra"],
    ]) {
      const r = tug(...args, "--json");
      expect(r.code).toBe(2);
      expect(JSON.parse(r.out).error.code).toBe("USAGE_ERROR");
    }
  });
  test("discover selection, execution and output flags from the schema", () => {
    const { commands } = JSON.parse(tug("help", "--json").out);
    const flags = (cmd: string) =>
      commands[cmd].options.map((o: { flag: string }) => o.flag).join(" ");
    for (const name of ["--top", "--since", "--list", "--keep"])
      expect(flags("find")).toContain(name);
    for (const cmd of ["capture", "find", "prove", "guard"]) {
      expect(flags(cmd)).toContain("--timeout");
      expect(flags(cmd)).toContain("--runner");
    }
    expect(JSON.parse(tug("--version", "--json").out)).toMatchObject({
      version: 1,
      cliVersion: pkg.version,
    });
  });
});

test("long command help separates selection, execution and output for humans and agents", () => {
  for (const cmd of ["capture", "find", "guard", "prove"]) {
    const r = tug(cmd, "--help");
    expect(r.out.split("\n")[0]?.length).toBeLessThan(100);
    expect(r.out).toContain("Execution:");
    expect(r.out).toContain("Output:");
    const doc = JSON.parse(tug(cmd, "--help", "--json").out);
    expect(doc.commands[cmd].options).toContainEqual(
      expect.objectContaining({
        name: "timeout",
        type: "string",
        group: "Execution",
        default: "120s",
      }),
    );
  }
});
