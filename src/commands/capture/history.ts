import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { scriptAt, walk } from "../../ast/script.ts";
import { findSymbol, locateCode, parseSource, type SymbolSpan } from "../../ast/source.ts";
import { splitInverse } from "../../ast/split.ts";
import { parseTargetSpec } from "../../core/args.ts";
import { UsageError } from "../../core/errors.ts";
import { gitOrThrow, gitTry } from "../../infra/git.ts";
import { SOURCE_FILE_PATTERN, TEST_FILE_PATTERN } from "../../infra/test-discovery.ts";

function only(items: string[], flag: string) {
  if (items.length !== 1)
    throw new UsageError(
      `Choose ${flag} from changed files or functions: ${items.join(", ") || "none eligible"}`,
    );
  return items[0] as string;
}
function blob(root: string, ref: string, file: string) {
  return gitOrThrow(root, ["cat-file", "blob", `${ref}:${file}`]);
}
function current(root: string, file: string) {
  const path = join(root, file);
  if (
    !lstatSync(path, { throwIfNoEntry: false })?.isFile() ||
    realpathSync(path) !== join(realpathSync(root), file)
  )
    throw new UsageError(`Expected a regular project file: ${file}`);
  return readFileSync(path, "utf8");
}
function changed(root: string, fix: string, parent: string, file: string) {
  const prior = blob(root, parent, file),
    fixed = blob(root, fix, file);
  const a = parseSource(file, prior),
    b = parseSource(file, fixed);
  return b.symbols.flatMap((span) => {
    if (!span.fn) return [];
    const old = findSymbol(a, span.path);
    if (!old.ok || old.symbol.path !== span.path || !old.symbol.fn || !findSymbol(b, span.path).ok)
      return [];
    const before = prior.slice(old.symbol.start, old.symbol.end);
    if (before === fixed.slice(span.start, span.end)) return [];
    return [{ target: `${file}#${span.path}`, file, span, fixed, before }];
  });
}

// Shrink the inverse only if replacing a unique AST node restores the exact parent symbol.
function inverse(file: string, text: string, span: SymbolSpan, before: string) {
  const body = text.slice(span.start, span.end);
  let code = body,
    replacement = before;
  const script = scriptAt(file, text, span);
  walk(script.program, (n) => {
    if (n.start < span.start || n.end > span.end || n.end - n.start >= code.length) return;
    if (!/Statement$|Expression$|^VariableDeclaration$/.test(n.type)) return;
    const lhs = text.slice(span.start, n.start),
      rhs = text.slice(n.end, span.end);
    if (lhs.length + rhs.length > before.length || !before.startsWith(lhs) || !before.endsWith(rhs))
      return;
    const part = text.slice(n.start, n.end);
    if (!locateCode(text, span, part).ok) return;
    code = part;
    replacement = before.slice(lhs.length, before.length - rhs.length);
  });
  return { code, replacement };
}

function candidates(root: string, ref: string, target?: string, tests?: string) {
  const rev = gitTry(root, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]);
  if (!rev.ok) throw new UsageError(`Unknown fix commit: ${ref}`);
  const fix = rev.out.trim();
  const parents = gitOrThrow(root, ["rev-list", "--parents", "-n", "1", fix])
    .trim()
    .split(" ")
    .slice(1);
  const parent = parents[0];
  if (!parent || parents.length !== 1)
    throw new UsageError(
      "Capture requires one parent. Fetch history for shallow clones and select a non-merge fix.",
    );
  const files = (filter: string) =>
    gitOrThrow(root, [
      "diff",
      "--no-renames",
      "--name-only",
      "-z",
      `--diff-filter=${filter}`,
      parent,
      fix,
      "--",
    ])
      .split("\0")
      .filter((f) => SOURCE_FILE_PATTERN.test(f) && !/[#\r\n]/.test(f) && !f.includes(" > "));
  const modified = files("M");
  const choices = files("AM").filter((f) => TEST_FILE_PATTERN.test(f));
  const test = tests;
  if (test !== undefined && !choices.includes(test))
    throw new UsageError(
      `--tests must name one added or modified test file: ${choices.join(", ")}`,
    );
  const source = target ? parseTargetSpec(target).file : undefined;
  const options = modified
    .filter((f) => !TEST_FILE_PATTERN.test(f) && (!source || source === f))
    .flatMap((f) => changed(root, fix, parent, f));
  return { fix, parent, modified, choices: tests ? [tests] : choices, options };
}
function select(
  root: string,
  { fix, parent, modified, options }: ReturnType<typeof candidates>,
  selected: string,
  test: string,
) {
  const item = options.find((x) => x.target === selected);
  if (!item)
    throw new UsageError(
      `Expected a modified function present in both revisions. Try --target ${options.map((x) => x.target).join(", ")}`,
    );
  const { file, span, fixed, before } = item;
  const text = current(root, file);
  const symbol = findSymbol(parseSource(file, text), span.path);
  if (
    !symbol.ok ||
    symbol.symbol.path !== span.path ||
    text.slice(symbol.symbol.start, symbol.symbol.end) !== fixed.slice(span.start, span.end) ||
    current(root, test) !== blob(root, fix, test)
  )
    throw new UsageError(
      `Selected function or test differs from the fix. Use a checkout at ${fix}`,
    );
  const oldTest = modified.includes(test) ? blob(root, parent, test) : undefined;
  const { code, replacement } = inverse(file, fixed, span, before);
  const subject = gitOrThrow(root, ["show", "-s", "--format=%s", fix]).trim();
  return {
    fix,
    parent,
    target: selected,
    test,
    oldTest,
    code,
    replacement,
    subject,
    parts: splitInverse(file, fixed, span, before),
  };
}

export function history(root: string, ref: string, target?: string, tests?: string) {
  const c = candidates(root, ref, target, tests);
  const test = only(c.choices, "--tests");
  return select(
    root,
    c,
    target ??
      only(
        c.options.map((o) => o.target),
        "--target",
      ),
    test,
  );
}
export function searchPlan(
  root: string,
  ref: string,
  limit: number,
  target?: string,
  tests?: string,
) {
  const c = candidates(root, ref, target, tests);
  const eligible = c.options.filter((o) =>
    target
      ? o.target === target
      : !/(^|\/)(?:tests?|__tests__|fixtures|__fixtures__|__mocks__)\//.test(o.file),
  );
  const total = eligible.length * c.choices.length;
  if (!total)
    throw new UsageError("No eligible changed function and test pair. Check --target and --tests.");
  // Stable score buckets keep at most eight times the pair budget in memory.
  const buckets = Array.from({ length: 8 }, () => [] as { target: string; test: string }[]);
  for (const test of c.choices) {
    const text = blob(root, c.fix, test);
    const stem = test
      .split("/")
      .pop()
      ?.replace(/[._](?:test|spec)\.[^.]+$/, "");
    for (const o of eligible) {
      const name = o.span.path.split(".").pop() ?? "";
      const file = o.file
        .split("/")
        .pop()
        ?.replace(/\.[^.]+$/, "");
      const score =
        Number(text.includes(name)) * 4 +
        Number(file === stem) * 2 +
        Number(Boolean(file && text.includes(`/${file}`)));
      const bucket = buckets[score];
      if (bucket && bucket.length < limit) bucket.push({ target: o.target, test });
    }
  }
  return {
    fix: c.fix,
    total,
    items: buckets
      .reverse()
      .flat()
      .slice(0, limit)
      .map((p) => select(root, c, p.target, p.test)),
  };
}
