// Isolated temporary project copies for non-destructive probing and parallel breaking.
// The working tree and its .git directory are never written to.
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gitTry } from "./git.ts";

export type Copy = {
  root: string;
  /** HEAD's commit, if the project is in a git repository. */
  commit?: string;
  /** Whether the files differ from that commit. */
  dirty: boolean;
  remove: () => void;
};

const SKIP = new Set(["node_modules", ".git", ".ct", ".tug"]);

function walkDir(root: string, dir = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walkDir(root, rel));
    else out.push(rel);
  }
  return out;
}

/** Directories whose node_modules a test may resolve from: root, package.json workspaces, and pnpm-workspace.yaml. */
function moduleDirs(root: string): string[] {
  const dirs = new Set<string>([""]);
  const patterns: string[] = [];
  try {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const ws: unknown = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages;
    if (Array.isArray(ws))
      for (const w of ws) if (typeof w === "string" && !w.startsWith("!")) patterns.push(w);
  } catch {}
  try {
    const pnpmPath = join(root, "pnpm-workspace.yaml");
    if (existsSync(pnpmPath)) {
      const doc = Bun.YAML.parse(readFileSync(pnpmPath, "utf8")) as { packages?: unknown };
      if (Array.isArray(doc?.packages))
        for (const w of doc.packages)
          if (typeof w === "string" && !w.startsWith("!")) patterns.push(w);
    }
  } catch {}
  for (const w of patterns) {
    try {
      for (const d of new Bun.Glob(w).scanSync({ cwd: root, onlyFiles: false })) dirs.add(d);
    } catch {}
  }
  return [...dirs];
}

const live = new Set<() => void>();
let hooked = false;
function removeOnExit(remove: () => void): void {
  live.add(remove);
  if (hooked) return;
  hooked = true;
  const all = () => {
    for (const f of live) f();
  };
  process.on("exit", all);
  for (const sig of ["SIGINT", "SIGTERM"] as const)
    process.on(sig, () => {
      all();
      process.exit(130);
    });
}

export function makeCopy(root: string, opts: { keep?: boolean } = {}): Copy {
  const listed = gitTry(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  const files = listed.ok ? listed.out.split("\0").filter(Boolean) : walkDir(root);
  const rev = gitTry(root, ["rev-parse", "HEAD"]);
  const commit = rev.ok ? rev.out.trim() : undefined;
  const status = gitTry(root, ["status", "--porcelain"]);
  const dir = mkdtempSync(join(tmpdir(), "tug-copy-"));
  const copy = join(dir, "project");
  mkdirSync(copy, { recursive: true });
  for (const f of files) {
    const from = join(root, f);
    const to = join(copy, f);
    const st = lstatSync(from, { throwIfNoEntry: false });
    if (st === undefined || st.isDirectory()) continue;
    mkdirSync(dirname(to), { recursive: true });
    if (st.isSymbolicLink()) symlinkSync(readlinkSync(from), to);
    else cpSync(from, to);
  }
  for (const d of moduleDirs(root)) {
    const from = join(root, d, "node_modules");
    const to = join(copy, d, "node_modules");
    if (existsSync(from) && !existsSync(to)) {
      mkdirSync(dirname(to), { recursive: true });
      symlinkSync(from, to, "dir");
    }
  }
  let removed = false;
  const remove = () => {
    if (removed || opts.keep) return;
    removed = true;
    live.delete(remove);
    rmSync(dir, { recursive: true, force: true });
  };
  removeOnExit(remove);
  return {
    root: copy,
    ...(commit ? { commit } : {}),
    dirty: commit === undefined || (status.ok ? status.out : "").trim() !== "",
    remove,
  };
}

/** Runs async tasks with bounded worker concurrency, each worker owning an exclusive Copy root. */
export async function runWithCopies<T>(
  root: string,
  primary: Copy,
  maxWorkers: number,
  tasks: T[],
  fn: (task: T, copyRoot: string) => Promise<void>,
): Promise<void> {
  if (tasks.length === 0) return;
  const workerCount = Math.max(1, Math.min(maxWorkers, tasks.length));
  const extras: Copy[] = [];
  const roots = [primary.root];
  for (let i = 1; i < workerCount; i++) {
    const c = makeCopy(root);
    extras.push(c);
    roots.push(c.root);
  }
  let next = 0;
  try {
    await Promise.all(
      roots.map(async (copyRoot) => {
        while (next < tasks.length) {
          const idx = next++;
          const task = tasks[idx];
          if (task !== undefined) await fn(task, copyRoot);
        }
      }),
    );
  } finally {
    for (const c of extras) c.remove();
  }
}
