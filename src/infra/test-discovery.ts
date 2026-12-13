// Test file discovery and path/glob filtering shared by audit, find, and runtime reach mapping.

export const SOURCE_FILE_PATTERN = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
export const TEST_FILE_PATTERN = /(\.|_)(test|spec)\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/;

/** All test files outside node_modules: *.test, *_test, *.spec, *_spec. */
export function testFiles(root: string): string[] {
  const glob = new Bun.Glob("**/*{.test,_test,.spec,_spec}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}");
  return [...glob.scanSync({ cwd: root, followSymlinks: false })]
    .filter((f) => !f.split("/").includes("node_modules"))
    .sort();
}

/** Matches a repo-relative test path against a `--tests` filter (exact path, directory prefix, or glob). */
export function matchesTestFilter(file: string, filters: string[]): boolean {
  if (filters.length === 0) return true;
  const normFile = file.replace(/^\.\//, "");
  for (const raw of filters) {
    const pat = raw.replace(/^\.\//, "").replace(/\/+$/, "");
    if (!pat) continue;
    if (normFile === pat || normFile.startsWith(`${pat}/`)) return true;
    if (/[*?[\]{}]/.test(pat) && new Bun.Glob(pat).match(normFile)) return true;
  }
  return false;
}
