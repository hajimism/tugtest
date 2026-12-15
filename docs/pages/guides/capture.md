# Capture a historical fix

Run from your project's root. Substitute `bun /path/to/tugtest/src/cli.ts` for `tug` when running from a checkout. Use trusted history. The command runs historical code and tests with your current environment.

```sh
tug capture --fix HEAD --auto
tug capture --fix HEAD --target src/order.ts#shipping --tests tests/order.test.ts --write
tug check && tug prove
tug guard
```

- Preview first. Select one existing changed function and one added or modified test file from a single-parent commit. Omit selectors when unambiguous. The selected function and test file must still match the fix.
- Only the function reverts to its parent text. Other code and dependencies stay current. Review the edit and failing test before using `--write`. It creates a new ledger without overwriting existing files.
- With `--json`, `improved: true` requires both test versions to pass on fixed code, two misses by the parent tests and two assertion failures by the fix tests on the inverse. A verified edit can also be saved when parent tests were absent, never reached the code or already caught it. Broken baselines and inconclusive runs prevent saving.
- By default, guard replays saved defects every time, including the first CI run. You can update test bindings and descriptions. E108 flags a mismatch between the ID and recorded edit or source. If a refactor invalidates the anchor, retire the old claim with a reason and provide a replacement.
- Multi-function reversals and automatic rename tracking are unsupported. See the [real fixes and negative control](https://github.com/hajimism/tugtest/blob/main/acceptance/dek/README.md).

## Fixes touching several functions or tests

`tug capture --auto` ranks changed function/test pairs by name and file hints and checks up to four pairs sequentially. It excludes common test and fixture directories from automatic function selection. Only a confirmed detection by the fix tests triggers the parent comparison. Adjust the pair budget with `--limit 8`. Timeouts apply per invocation.

`--auto --write` requires a complete search and exactly one verified pair. Multiple verified pairs (`ambiguous`), an exhausted budget (`incomplete`), or no verified pair (`unconfirmed`) exit 1 without writing. Inspect `search.attempts` in `--json` for witnesses and `improved`, then narrow with `--target` or `--tests`. `before: skipped` means the parent comparison was omitted.

Saved defects can follow formatting changes when exactly one matching syntax node remains in the function. A multiline template edit can preserve unrelated additions when the surrounding lines still match. See `adapted` in `guard --json`. Duplicate matches and extracted logic require review. The ledger stays intact.
