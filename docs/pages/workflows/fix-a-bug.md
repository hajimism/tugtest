# Verify a bug fix

> Fix free shipping for orders of exactly 100. Make sure the bug cannot slip back unnoticed.

## 1. Reproduce the old behavior

After committing the focused fix and test together, confirm HEAD is the intended single-parent fix. Preview it from the target root.

```sh
tug capture --fix HEAD --auto --json
```

In the [shipping demo](/tugtest/start/quickstart/), restoring `>` in place of `>=` leaves 101 free but charges 5 at 100. The test should fail on that exact difference. Inspect the inverse in `yaml` when available and read `witnesses`. The relevant result fields are shown below.

```json
{
  "before": "survived",
  "after": "detected",
  "improved": true
}
```

## 2. Decide what to do next

| Preview | Next step |
| --- | --- |
| `improved: true` | Report a measured gain over the passing parent tests. |
| No parent test | Report only what the new test detects. |
| `ambiguous` or `incomplete` | Read `search.attempts` and [narrow the pair](/tugtest/guides/capture/). |
| `splitCount > 1` | [Check each edit](/tugtest/guides/split/) before saving. |
| `survived` | Test 100, run the ordinary suite and include that test in the fix before retrying. |
| `undetermined` | Investigate the runner before drawing conclusions. |

Follow your repository's history policy. If the threshold is disputed, [ask the owner](/tugtest/workflows/intent/) before changing the test.

## 3. Keep the regression

When saving is in scope and the single verified pair matches the request, run the following. Stop on failure. Review the new file in `tug/` and include it with the change.

```sh
tug capture --fix HEAD --auto --write --json
tug check --json && tug guard --all --json --quiet
```

**Example report**

> Both versions passed on fixed code. With the old comparison, 101 missed twice and the free shipping assertion at 100 failed twice. I saved that comparison for guard. This checks the threshold only.
