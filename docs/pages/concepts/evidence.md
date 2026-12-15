# Read the evidence

- **survived** means a test reached the code and still passed with a specific edit. Decide whether the behavior matters before adding an assertion.
- **unreached** means no successful probe recorded a hit in the selected tests. Check skipped files and test scope.
- **detected** requires a reported assertion failure twice, with matching file, suite path, test name and failure kind for each non-timeout failure. The terminal shows an example witness. Inspect individual edits and failures with `--json`.
- **undetermined** means the evidence was insufficient. A load failure or an exception alone cannot establish detection. Runner classification depends on reported types and messages.

**Upgrading guard** triggers revalidation until you save a baseline under the new policy. A previously held claim can now block CI. Run `tug prove` and inspect the failing test before updating your baseline.

The [dek replay](https://github.com/hajimism/tugtest/blob/main/acceptance/dek/replay.ts) compares two versions of a real test against the same fixed code. Bypassing the single-input transformation in `Bun.stripANSI(input).split(...)` survived with the parent tests. The added color diagnostic test caught it twice. This measures one known regression. See the [protocol](https://github.com/hajimism/tugtest/blob/main/acceptance/dek/README.md).
