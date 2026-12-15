# Reduce CI time

Tug shares a reach run when explicit test files and test names match. It still checks each break independently. Guard can also reuse recent results.

## Choose a mode

| Suite | Setting |
| --- | --- |
| Ordinary claims | Eligible results are reused by default. |
| Deterministic Bun captures with explicit tests and only local static imports | Opt in with `--incremental linux-bun-v1` or the Action input `incremental-context: linux-bun-v1`. |
| Depends on clocks, randomness, services or untracked data | Use `tug guard --all` on every run. |

## Establish the baseline

Run a full check initially and periodically on trusted main.

```sh
tug guard --all --incremental linux-bun-v1
```

Promote a successful `.tug/guard.json` to `.tug/baseline.json`. Restore it for PRs and add `--require-baseline`. The [Action](/tugtest/guides/action/) promotes successful guard results on default-branch pushes.

Keep the context key stable across commits. Rotate it when the CI image, environment variables or other external inputs change. Static analysis cannot establish determinism.

## Check what ran

Only matching `held` results under 24 hours old qualify. Reuse preserves the original timestamp. Changes to claims, tests, transitive imports, tracked configuration, runtime, timeout or seed trigger new checks. Untraceable dependencies such as dynamic imports or third-party packages also trigger fresh runs.

Inspect `guard --json` for `reuse.verified`, `reuse.reused`, `reuse.reasons` and the oldest known verification time in `reuse.oldest`.

Compare the [scale experiment](/tugtest/evidence/performance/) with the [evaluation of real fixes](/tugtest/evidence/results/).
