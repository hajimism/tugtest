# Capture a historical fix

Save a real bug as a repeatable check. Tug restores one function to its parent version in a temporary copy. The surrounding code and dependencies stay current.

## 1. Preview the change

Run from your [project root](/tugtest/start/install/). Use trusted history because the command runs old code and tests. Choose a single-parent fix with an existing function and an added or changed test file. Both must still match the fix.

```sh
tug capture --fix HEAD --auto --json
```

`--auto` ranks pairs by function and file names, skipping common test and fixture directories when choosing functions. It tries up to four pairs in order. Each run has its own timeout. If the selection is obvious, you can omit `--auto`.

## 2. Choose the right pair

Read `search.attempts` for the inverse, witnesses and `improved`. A complete search with exactly one verified pair allows `--auto --write`. The following results exit 1 without saving.

| Status | What to do |
| --- | --- |
| `ambiguous` | Several pairs verified. Specify `--target` and `--tests`. |
| `incomplete` | Some pairs remain. Narrow the selection or raise the budget with `--limit 8`. |
| `unconfirmed` | No pair verified. Check normal test failures, reach and assertions. |

If `splitCount` is at least two, [check each edit](/tugtest/guides/split/) before saving.

## 3. Read the comparison

Tug compares the parent tests only after the new tests catch the bug. `before: skipped` means the comparison was omitted.

**Only `improved: true` establishes a gain.** Both test versions passed on fixed code. With the bug restored, the parent missed twice and the new test failed an assertion twice.

A verified edit can still be saved if the parent tests were absent, never reached the code or already caught it. Broken baselines and inconclusive runs prevent saving.

## 4. Save and verify

Review the inverse and the failing assertion. Substitute your verified function and test below. Tug creates a new file and refuses to overwrite an existing ledger.

```sh
tug capture --fix HEAD --target src/order.ts#shipping --tests tests/order.test.ts --write
```

```sh
tug check && tug prove && tug guard
```

## When the implementation changes

By default, guard replays saved defects on every run, including the first. Update descriptions and test bindings as needed. Changing the recorded source or edit can invalidate the ID (E108).

Formatting changes can still match a unique syntax node. A multiline template can preserve unrelated additions if the surrounding lines match. Look for `adapted` in `guard --json`. The ledger stays intact.

Duplicate matches, moved logic and renamed functions require review. If the old bug can no longer be replayed, retire the claim with a reason and supply a replacement. Multi-function reversals are unsupported. See [real fixes and a negative control](https://github.com/hajimism/tugtest/blob/main/acceptance/dek/README.md).
