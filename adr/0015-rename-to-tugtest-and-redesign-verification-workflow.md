# 15. Rename to tugtest and redesign verification workflow

Date: 2026-12-13

## Status

Accepted

## Context

The earlier `confidence-tree-ts` (`ct`) design established strong empirical proof that seam-level breaking across process and browser boundaries finds wiring bugs that green unit and E2E suites miss. However, a product and architectural review surfaced structural issues that prevented everyday adoption and left security/integrity gaps under AI-assisted development:

1. **Naming and positioning**: "confidence tree" sounded like a documentation methodology or statistics package, and the binary `ct` collides with existing system/CLI tools. The real job is pulling on wiring seams to confirm they hold — an engineering *tug test*.
2. **Adoption friction**: Requiring a hand-maintained `confidence/*.yaml` ledger with explicit `tests:` paths before getting value created high day-1 friction.
3. **Speed and reliability bugs**:
   - `parseJunit` used a regex that broke on `>`, `=>`, or `<T>` inside XML attributes.
   - `invocations()` combined `--test-name-pattern` across multiple test files, causing cross-file false reach when test names collided.
   - `probe.ts` fired `globalThis.fetch` even in Node/Bun after succeeding on the file sink, interfering with mocked `fetch` tests, and did not normalize Windows backslashes in temp paths.
   - `prove` and `find` ran every break sequentially in a single copy.
4. **AI anti-tampering and ratchet loopholes**:
   - There was no zero-execution static gate to catch test theater (zero assertions, weak matchers, tautologies, empty catches, skipped tests, self-mocks) or PR test tampering (deleting/skipping tests, weakening assertions, adding `generate: false`).
   - In `guard`, a previously `held` claim degrading to `undetermined` (timeout, slow, unstable, load error) passed CI instead of blocking, and missing baselines failed open.
   - Disclosed holdout breaks from CI could not be replayed locally by `prove`.
   - Narrow 1-line seams could have fewer than two holdout candidates, and helper-file edits did not always re-trigger dependent claims.
5. **Missing seam types and human intent loop**:
   - Dataflow seams (`const x = fn(a)`), JSX prop seams (`<Comp prop={x} />`), and declared call-order seams (`order: [a, b]`) were not broken or checked, while arid logging calls (`console.log`) created noise.
   - Ledger rules 4 (fake-to-contract binding) and 7 (append-only human decisions) and counterfactual intent questions (`ask` / `decide`) were unimplemented.

## Decision

We rename the project to `tugtest` (`tug`) and redesign its CLI, verification engine, ledger rules, and agent integration around a progressive workflow:

1. **Rename package and CLI**:
   - Package name: `tugtest`. CLI binary: `tug` (with `tugtest` alias).
   - Default local state directory: `.tug/` (`results.json`, `baseline.json`, `guard.json`, `disclosed.json`).
   - Default ledger directory: `tug/*.yaml` (with full backward compatibility for `confidence/*.yaml` and legacy `joins:` alongside `seams:`).
   - Holdout seed environment variable: `TUG_SEED` (falls back to `CT_SEED`).
   - Primary CLI, error, and JSON output language: English (`README.md` in English, `README.ja.md` in Japanese).
2. **Progressive CLI workflow**:
   - `tug audit [--diff <ref>] [--strict] [--json]`: `<1s` static test-integrity and PR diff anti-tampering gate (`A101`–`A106`, `A201`–`A204`).
   - `tug find <file#symbol> | --diff <ref> | --hotspots [--top N] [--since <range>] [--list] [--jobs N] [--json]`: zero-config seam discovery with arid-node filtering, module-boundary tagging, and parallel execution.
   - `tug prove [claims] [--jobs N] [--json]`: parallel reach-and-break proof; omits-`tests:` thin-ledger claims auto-resolve covering tests via runtime reach; breaks `order:` seams (`swap-order`), dataflow calls (`replace-call`), and JSX props (`delete-jsx-prop`); replays locally persisted disclosed breaks from `.tug/disclosed.json`.
   - `tug guard [--base <ref>] [--baseline <file>] [--out <file>] [--require-baseline] [--all] [--jobs N] [--comment <file>] [--json]`: closes the `held -> undetermined` loophole, adds `--require-baseline` fail-closed mode, widens holdout candidates to enclosing symbols when a seam has `< 2` candidates, invalidates claims when helper files referenced by tests change since `--base`, and persists disclosed surviving breaks to `.tug/disclosed.json`.
   - `tug check [--base <ref>] [--json]`: enforces ledger rules 1–4, 6, and 7 (including actual `order:` verification, `fakes` contract binding `E104`, and append-only `decisions.jsonl` `E107`).
   - `tug ask [--format chat|json] [--json] [--limit N]` and `tug decide <question|claim> <spec|bug|ignore|rewrite|unsure> --quote "<words>" [--by <name>]`: counterfactual human-intent loop backed by append-only `decisions.jsonl`.
   - Keep the interface CLI-only with structured `--json` output rather than duplicating a stdio MCP server (local coding agents already invoke CLI commands directly, avoiding extra schema token overhead and duplicate flag maintenance).
3. **Reliability hardening**:
   - Replace regex JUnit XML parsing with a quote-aware XML tag/attribute scanner (`scanXmlTags`).
   - Scope `--test-name-pattern` invocations per file to eliminate cross-file false reach.
   - Skip `globalThis.fetch` in probes when the `node:fs` file sink succeeds, and normalize Windows path separators.
   - Support pnpm workspace `node_modules` symlinking in isolated copies.

## Consequences

- Teams and coding agents get immediate value on day 1 with zero config (`tug audit`, `tug find --diff origin/main`), and adopt the thin `tug/*.yaml` ledger only for critical invariants they want to lock with `tug guard`.
- Previously accepted ADRs 0004–0014 remain in the repository for historical traceability; new behavior (English output, `.tug/` defaults, closed `held -> undetermined` ratchet, `audit`/`ask`/`decide`) supersedes their conflicting CLI/path details while preserving backward compatibility with `confidence/*.yaml`, `joins:`, and `CT_SEED`.
- `bun test` remains the primary executed runner; `detectRunner` and `buildRunnerCommand` in `src/run.ts` prepare Vitest/Jest command shapes, while full Vitest/Jest JUnit integration tests remain future work.
