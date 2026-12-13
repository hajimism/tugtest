// Unified Git subprocess wrapper. Only this module may spawn `git` directly.

type GitResult = { ok: boolean; out: string; err: string };

export function gitTry(cwd: string, args: string[]): GitResult {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return {
    ok: r.exitCode === 0,
    out: r.stdout.toString(),
    err: r.stderr.toString(),
  };
}

export function gitOrThrow(cwd: string, args: string[]): string {
  const r = gitTry(cwd, args);
  if (!r.ok) throw new Error(`git ${args[0]}: ${r.err.trim()}`);
  return r.out;
}

export function gitCommitExists(cwd: string, ref: string): boolean {
  return gitTry(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).ok;
}

/** Reads many `<sha>:<path>` blobs in a single `git cat-file --batch` invocation. */
export function batchCatFiles(root: string, specs: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (specs.length === 0) return out;
  const input = `${specs.join("\n")}\n`;
  const r = Bun.spawnSync(["git", "cat-file", "--batch"], {
    cwd: root,
    stdin: Buffer.from(input, "utf8"),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (r.exitCode !== 0) return out;
  const buf = Buffer.from(r.stdout);
  let pos = 0;
  for (const spec of specs) {
    if (pos >= buf.length) break;
    const nl = buf.indexOf(0x0a, pos);
    if (nl < 0) break;
    const header = buf.subarray(pos, nl).toString("utf8");
    pos = nl + 1;
    if (header.endsWith(" missing")) continue;
    const parts = header.split(" ");
    const size = Number(parts[parts.length - 1]);
    if (!Number.isFinite(size) || size < 0) break;
    if (parts[1] === "blob") {
      out.set(spec, buf.subarray(pos, pos + size).toString("utf8"));
    }
    pos += size + 1; // payload + trailing LF
  }
  return out;
}

/** The new-side line ranges each file's hunks touch, from a `git show -U0` or `git diff -U0`. */
export function changedLines(diff: string): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>();
  let file: string | undefined;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line === "+++ /dev/null" ? undefined : line.slice(6);
      continue;
    }
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (m && file !== undefined) {
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      const ranges = out.get(file) ?? [];
      ranges.push([Math.max(1, start), Math.max(1, start + count - 1)]);
      out.set(file, ranges);
    }
  }
  return out;
}

export function blameAuthor(root: string, file: string, line: number): string | undefined {
  const r = gitTry(root, ["blame", "-L", `${line},${line}`, "--porcelain", "--", file]);
  if (!r.ok) return undefined;
  const m = /^author (.+)$/m.exec(r.out);
  return m?.[1]?.trim();
}
