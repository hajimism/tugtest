# 16. Multi-runner execution, find propose, and GitHub Action

Date: 2026-12-14

## Status

Accepted

## Context

`tugtest` previously executed tests only through `bun test` with JUnit XML output. Real TypeScript repositories — including monorepos such as `dek` — routinely mix Bun unit tests with Vitest web packages, Jest suites, and Playwright E2E specs under nested `package.json` subpackages. Additionally, moving from zero-config `tug find` discovery into a thin `tug/<area>.yaml` ledger required hand-writing YAML entries, and adopting `tug audit` + `tug guard` in GitHub Actions required duplicating boilerplate for Bun setup, baseline caching, `TUG_SEED` wiring, and PR comment upserts.

## Decision

1. **Multi-runner execution (`src/run.ts`, `--runner <auto|bun|vitest|jest|playwright>`)**:
   - Add `RunnerKind = "bun" | "vitest" | "jest" | "playwright"` and `RunnerOption = RunnerKind | "auto"` (default `"auto"`).
   - Detect each test file's runner from imports (`bun:test`, `vitest`, `@playwright/test`, `@jest/globals`) and walk up to the nearest `package.json` to resolve the subpackage working directory (`baseDir`).
   - Group selected test files by `(runner, baseDir)` and run each group in its subpackage `cwd` using the local runner binary when present:
     - Bun: `bun test --reporter=junit --reporter-outfile=<xml>`
     - Vitest: `vitest run --reporter=junit --outputFile=<xml>`
     - Jest: `jest --json --outputFile=<json>` (parsed natively by `parseJestJson` without extra reporter plugins)
     - Playwright: `playwright test --reporter=junit` with `PLAYWRIGHT_JUNIT_OUTPUT_NAME=<xml>`
   - Extend `parseJunit` to normalize Bun, Vitest, and Playwright XML shapes (including `classname` file fallbacks, `<failure>` text body fallbacks, `›` / `>` title separators, and macOS `/var` symlink resolution).
   - Expose `--runner` on `tug find`, `tug prove`, and `tug guard`. In `tug find` with `--runner auto`, skip foreign-runner files whose local binary is not installed in the project so mixed monorepos fail gracefully rather than crashing reach collection.

2. **Thin ledger drafting (`tug find --propose`, `--propose-out <file>`, `--area <name>`)**:
   - Add `formatPropose(result, { area })` in `src/find.ts` and `uniqueCode` snippet disambiguation on `CandidateResult` so emitted seams satisfy `tug check` Rule 3 uniqueness even when short code repeats within a symbol.
   - Draft `source: impl` claims for every `survived` and `unreached` seam so teams can immediately validate the file with `tug check` and feed it into `tug ask` / `tug decide`.

3. **Composite GitHub Action (`action.yml`) and repository rename (`hajimism/tugtest`)**:
   - Ship `action.yml` at the root of `hajimism/tugtest` so repositories can adopt Layer 0 + Layer 3 with a single `uses: hajimism/tugtest@main` step.
   - Wire `oven-sh/setup-bun`, action dependency install, `actions/cache` for `.tug/baseline.json`, `tug audit --diff`, `tug check --base` + `tug guard` (passing `TUG_SEED` strictly via step `env:`), baseline promotion on default-branch push, and idempotent PR comment upsert using the `<!-- tugtest-guard -->` marker.
   - Rename the GitHub repository from `hajimism/confidence-tree-ts` to `hajimism/tugtest` and keep `private: true` in `package.json` until public npm release.

## Consequences

- Projects using Vitest, Jest, Playwright, or mixed monorepos can run `tug find`, `tug prove`, and `tug guard` natively without rewriting tests for `bun test`.
- Teams can bootstrap a valid `tug/<area>.yaml` ledger directly from `tug find --propose` and verify it immediately with `tug check`.
- CI onboarding drops to a single GitHub Actions step while keeping `TUG_SEED` isolated in environment variables and preserving the `.tug/baseline.json` ratchet across runs.
- Non-Bun runners still require their respective local binaries (`vitest`, `jest`, or `playwright`) to be installed in the target repository's `node_modules/.bin`.
