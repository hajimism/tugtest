# Read the evidence

Each result describes one edit in a particular test run. Start with the outcome, then inspect the failing assertion.

| Outcome | What to check |
| --- | --- |
| **detected** | Which assertion failed both times? |
| **survived** | The test reached the code and passed. Does the change affect a requirement? |
| **unreached** | No probe recorded a hit. Check test selection and skipped files. |
| **undetermined** | The evidence is incomplete. Check runner output and load failures. |

## What counts as detection?

An assertion must fail twice. For non-timeout failures the file, suite path, test name and failure kind must match. A load error or exception alone is insufficient. Classification depends on the types and messages the runner reports.

The terminal shows an example test that caught the edit. Use `--json` to inspect the edits and failure details.

## When guard changes

**Upgrading guard** triggers revalidation until you save a baseline under the new policy. A previously held claim can now block CI. Run `tug prove` and inspect the failing test before updating your baseline.

## A real regression

The [dek replay](https://github.com/hajimism/tugtest/blob/main/acceptance/dek/replay.ts) compares two versions of a real test against the same fixed code. Bypassing the single-input transformation in `Bun.stripANSI(input).split(...)` survived with the parent tests. The added color diagnostic test caught it twice. This measures one known regression. See the [protocol](https://github.com/hajimism/tugtest/blob/main/acceptance/dek/README.md).
