# Reduce CI time

Identical explicit test selections share a reach run. Each break still gets its own verification. For ordinary claims, guard reuses eligible results by default. For saved defects, opt in only for deterministic Bun suites with explicit tests and local static imports using `tug guard --incremental linux-bun-v1` or the Action input `incremental-context: linux-bun-v1`.

- Keep the context stable across commits and change it when external inputs such as the CI image or environment change. Static analysis cannot establish determinism. Use `tug guard --all` for suites that depend on clocks, randomness, services or untracked fixtures.
- Only matching `held` evidence under 24 hours old qualifies. Reuse preserves its original timestamp. Changes to claims, test files, transitive imports, tracked configuration, runtime, timeout or seed trigger fresh checks. Unsupported dependencies such as dynamic imports and third-party packages also trigger fresh checks.
- Start with `tug guard --all --incremental linux-bun-v1`. Promote a successful trusted main-branch `.tug/guard.json` to `.tug/baseline.json`. Restore it on PRs and add `--require-baseline`. Run the full command periodically. The Action promotes results on successful guard runs on default-branch pushes.
- In `--json`, inspect `reuse.verified`, `reuse.reused`, `reuse.reasons` and the oldest known reused verification time (`reuse.oldest`). See the [scale experiment](https://github.com/hajimism/tugtest/blob/main/acceptance/scale.md).

The [practical evaluation](https://github.com/hajimism/tugtest/blob/main/acceptance/practical.md) covers automatic selection on real fixes and the cost of maintaining text anchors after formatting.
