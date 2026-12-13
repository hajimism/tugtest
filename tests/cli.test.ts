import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import pkg from "../package.json";

const CLI = join(import.meta.dir, "../src/cli.ts");

function tug(...args: string[]) {
  const r = Bun.spawnSync(["bun", CLI, ...args], { stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

describe("tug CLI", () => {
  test("--version prints the package's version", () => {
    const r = tug("--version");
    expect(r.code).toBe(0);
    expect(r.out.trim()).toBe(pkg.version);
  });

  test("--help prints the usage and exits 0", () => {
    const r = tug("--help");
    expect(r.code).toBe(0);
    expect(r.out).toContain("Usage: tug <command>");
    expect(r.out).toContain("audit");
    expect(r.out).toContain("ask");
    expect(r.out).toContain("--propose");
    expect(r.out).toContain("--runner");
    expect(r.out).not.toContain("mcp");
  });

  test("with no command, prints the usage on stderr and exits 2", () => {
    const r = tug();
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(r.err).toContain("Usage: tug <command>");
  });

  test("an unknown command is named, with the usage, and exits 2", () => {
    const r = tug("nope");
    expect(r.code).toBe(2);
    expect(r.err).toContain('tug: unknown command "nope"');
    expect(r.err).toContain("Usage: tug <command>");
  });
});
