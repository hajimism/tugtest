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

## 2. Decide what the evidence supports

- Only `improved: true` establishes a measured gain over passing parent tests. If the old test was absent, report only what the new test detects.
- For `ambiguous` or `incomplete`, read `search.attempts` and [narrow the pair](/tugtest/guides/capture/). If `splitCount > 1`, [test each edit separately](/tugtest/guides/split/) before saving.
- If the bug survives, test 100, rerun the ordinary tests, then include the new test in the fix commit before retrying. Respect the repository's history policy. For an inconclusive run, diagnose the runner. Stop and [ask](/tugtest/workflows/intent/) if the threshold is disputed.

## 3. Keep the regression

When saving is in scope and the single verified pair matches the request, run the following. Stop on failure. Review the new file in `tug/` and include it with the change.

```sh
tug capture --fix HEAD --auto --write --json
tug check --json && tug guard --all --json --quiet
```

**Example report**

> Both versions passed on fixed code. With the old comparison, 101 missed twice and the free shipping assertion at 100 failed twice. I saved that comparison for guard. This checks the threshold only.
