# What guard protects

A claim names behavior and its source. A ledger groups claims. The baseline stores previous evidence for each claim. A ratchet keeps a previously caught break from silently slipping through. `prove` asks whether all selected claims hold today. `guard` compares evidence and also checks saved historical defects on the first run.

- **Per-claim ratchet**: Once a break is detected in the baseline, if it survives twice on a later PR — or if a previously `held` claim degrades to `undetermined` (timeout, slow, unstable, load failure) — CI fails.
- **Holdout breaks**: Seeded deterministically from `TUG_SEED` and seam code (widening to the enclosing symbol when a 1-line seam has fewer than 2 candidates). Hidden breaks are never printed to stdout; if one survives, it is disclosed in the PR comment **and** written to `.tug/disclosed.json` so developers can reproduce it locally with `tug prove`.
- **Fail-closed option**: `--require-baseline` prevents CI from silently passing when a baseline artifact is missing or corrupted.

Or invoke `tug guard` directly in any CI:

```bash
# In CI with a repository secret TUG_SEED:
TUG_SEED="$CI_TUG_SEED" tug guard \
  --base origin/main \
  --baseline .tug/baseline.json \
  --out .tug/guard.json \
  --require-baseline \
  --comment .tug/comment.md
```
