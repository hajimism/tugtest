# GitHub Actions

For a Bun project with a ledger, put this in `.github/workflows/tugtest.yml`. Adapt the branch, runner setup and install step to your repository. Pin actions to reviewed commits for production.

```yaml
name: Regression checks
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: oven-sh/setup-bun@v2
      - run: bun install --frozen-lockfile
      - uses: hajimism/tugtest@main
        with:
          require-baseline: false
          comment: false
```

## Establish a baseline

1. Run on a trusted push to the default branch. A successful guard promotes its result to the baseline cache.
2. After that first success, set `require-baseline: true`. A missing or corrupt baseline now fails the check. Fetch the comparison history. Losing the last ledger blocks the Action when the base shows one, a baseline exists or one is required.
3. For static audit alone set `guard: false`. For a PR comment enable `comment` and give the job permission to write PR comments where supported. Fork PRs may have read-only tokens. Supply `seed` from `secrets.TUG_SEED` only for trusted runs. Without a seed the holdout is skipped.

## Inputs and outputs

`base` defaults to the PR base on origin or `origin/main`. `baseline` defaults to `.tug/baseline.json`. `working-directory` is the project root (default `.`). Defaults are `audit: true`, `audit-strict: false`, `guard: true`, `comment: true`, `runner: auto`, `jobs: 4` and `bun-version: 1.4.4`. See [incremental-context](/tugtest/guides/scale/) for optional reuse.

Read `audit-ok` and `guard-ok` as true, false or skipped. `comment-file` points to the generated report when available. See [action.yml](https://github.com/hajimism/tugtest/blob/main/action.yml) and [manual CI](/tugtest/concepts/ratchet/).
