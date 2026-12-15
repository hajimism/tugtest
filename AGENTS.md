# tugtest (`tug`)

Seam-verification CLI for TypeScript: it pulls on the seams where a project's parts connect, catches test theater and PR tampering statically, finds where no test notices a broken seam, and ratchets proven confidence in CI. Written in TypeScript on Bun, run as `tug` (`tugtest`).

The product spec lives in `docs/pages/` (English primary), `docs/pages/ja/` (Japanese) and the generated CLI reference. The READMEs are short entry points. Keep what is verified separate from what is on the roadmap.

## Built so far

- `tug capture`: preview historical fixes, search function/test pairs with `--auto`, verify individual edits with `--split`, and save verified claims with `--write`.
- `tug help --json` and `tug guide`: command metadata and instructions for agents.
- `tug audit`: `<1s` static test-integrity & PR diff anti-tampering gate (`A101`–`A106`, `A201`–`A204`, `--diff`, `--strict`, `--json`).
- `tug find <file#symbol> | --diff <ref> | --hotspots`: zero-config seam candidates (with arid-log exclusion & module-boundary tagging), reach map by test file, parallel seam breaks, `--tests` scoping, `--runner`, and `--propose` / `--propose-out` thin ledger drafting.
- `tug prove`: reach, break (calls, dataflow, conditions, properties, returns, JSX props, `order:` swaps, ledger breaks, and locally persisted disclosed breaks from `.tug/disclosed.json`), 2-run confirmation, multi-runner execution (`--runner auto|bun|vitest|jest|playwright`), parallel worker copies (`--jobs`), runtime test auto-resolution when `tests:` is omitted, `--json`, and `.tug/results.json`.
- `tug guard`: per-claim ratchet against `.tug/baseline.json` (closing `held -> undetermined` regressions), `--require-baseline` fail-closed mode, `TUG_SEED` holdout breaks (with symbol-scope widening and `.tug/disclosed.json` persistence), helper-diff invalidation, `--runner`, and `--comment <file>`.
- `action.yml`: composite GitHub Action (`uses: hajimism/tugtest@main`) wiring Bun setup, `tug audit --diff`, `.tug/baseline.json` cache, `tug check` + `tug guard` (`TUG_SEED`), and idempotent PR comment upsert.
- `tug check`: ledger rules 1–4, 6, and 7 (including `order:` verification, `fakes` contract binding `E104`, and append-only `decisions.jsonl` `E107`), reading `tug/*.yaml` (and legacy `confidence/*.yaml`).
- `tug ask` & `tug decide`: counterfactual human-intent loop backed by append-only `tug/decisions.jsonl`.

## Layout

- `src/`: layered one-way DAG enforced by `tests/arch.test.ts` (zero cycles, <= 350 lines/file):
  - `src/core/`: Layer 0 pure domain types, errors, hashing, text helpers.
  - `src/infra/`: Layer 1 git, isolated worktree copies, test-file discovery.
  - `src/ast/`: Layer 1 pure oxc-parser AST symbol/code locating, break generation, probe placement.
  - `src/runtime/`: Layer 2 multi-runner detection & execution, probe sinks, pure report parsing & 2-run judgment.
  - `src/ledger/`: Layer 2 ledger YAML schema, git historical ledger, `.tug/` state & `decisions.jsonl` stores.
  - `src/engine/`: Layer 3 shared seam-verification pipeline (`plan.ts`, `verify.ts`).
  - `src/commands/<name>/`: Layer 4 per-command orchestration, pure rules/ratchet, and formatters (no cross-command imports).
  - `src/cli.ts`: Layer 5 thin CLI entry point.
- `tests/`: `bun test` (including `tests/arch.test.ts` for layer, purity, git-adapter, unused-export, and line-limit invariants, and `tests/json-contract.test.ts` for CLI `--json` v1 contracts).
- `tug/`: dogfooded thin ledger for `tugtest` itself.
- `adr/`: decision records.
- `acceptance/`: acceptance runs against real projects (`acceptance/dek/` is dek `b5db9910`).

## Rules

- **Test first.** Write the failing test, then the code. A behaviour the documentation describes is done when a test shows it.
- **Keep the spec current.** If code and docs disagree, identify which is wrong. Update both languages in the same commit as behavior changes. See `docs/README.md` for generated files and translation checks.
- **Only claim what was shown.** Keep verified behavior separate from roadmap items throughout the site and READMEs.
- **Commits are Conventional Commits**, `!` for a breaking change.
- **Decisions go in `adr/`**: the command and its flags, `--json` shapes, the ledger's fields, the config, runtimes and dependencies, and anything breaking. Write one with `mise exec -- adrs new "Title"`, fill every section, and run `mise exec -- adrs doctor`. Never rewrite an accepted record; supersede it.

## Before you report work as done

Run what CI runs: `bunx biome ci .` (or `bunx --bun biome ci .`), `bun run typecheck` (or `bun --bun run typecheck`), `bun test`, and `mise exec -- adrs doctor`. For documentation and CLI help changes also run `cd docs && bun install --frozen-lockfile && bun run build`.
