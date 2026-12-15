# Separate two changes in one fix

Run `bun run demo:split`. One commit fixes free shipping at 100 and uppercases a currency code. Later, a test changes its input to 101. Restoring both bugs still fails the currency test, masking the missed boundary.

| Replay | Input 100 | Input 101 |
| --- | --- | --- |
| Both edits together | Both tests fail | Only currency fails. Guard warns against a baseline |
| Shipping alone | Shipping fails | Tests pass. Guard blocks |
| Currency alone | Currency fails | Currency fails |

## Select one pair

When a preview or an `--auto` attempt reports `splitCount` of two or more, select that same function and test file with `--split`. Zero means no supported split was found. Omit `--auto` for this step.

```sh
tug capture --fix HEAD --split --json
```

Only unique, disjoint binary/logical operator or literal value edits that together reconstruct the exact parent function qualify. Unsupported selections exit 2. Above the budget (four edits by default, configurable with `--limit`), exit 1 without running tests. Ordinary capture still replays the combined edit.

## Review each edit before saving

Review each inverse and failing test in `edits[]`. Any unconfirmed edit exits 1 without saving. When all verify, `--write` creates one new file with a separate claim per edit. Overall `improved` requires a measured gain on every edit. Check the intended behavior yourself.

```sh
tug capture --fix HEAD --split --write
tug check && tug guard --all
```

## When a test stops catching an edit

Inspect `guard --json` for `witnessLosses[]` even on success. When a historical edit is still caught but a baseline assertion test name disappears, guard warns because a rename can look the same. Identical names can hide changes. On failed historical replays, use `changes[].replay` for the target, tests and previous witnesses, then recheck with `tug prove <id>`.
