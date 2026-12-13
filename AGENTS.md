# tugtest (`tug`)

Seam-verification CLI for TypeScript: it pulls on the seams where a project's parts connect, catches test theater and PR tampering statically, finds where no test notices a broken seam, and ratchets proven confidence in CI. Written in TypeScript on Bun, run as `tug` (`tugtest`).

`README.md` (English primary) and `README.ja.md` (Japanese) are the spec. Keep what is verified separate from what is on the roadmap.

## Built so far

- `tug audit`: `<1s` static test-integrity & PR diff anti-tampering gate (`A101`–`A106`, `A201`–`A204`, `--diff`, `--strict`, `--json`).
- `tug find <file#symbol> | --diff <ref> | --hotspots`: zero-config seam candidates (with arid-log exclusion & module-boundary tagging), reach map by test file, parallel seam breaks, `--tests` scoping, `--runner`, and `--propose` / `--propose-out` thin ledger drafting.
- `tug prove`: reach, break (calls, dataflow, conditions, properties, returns, JSX props, `order:` swaps, ledger breaks, and locally persisted disclosed breaks from `.tug/disclosed.json`), 2-run confirmation, multi-runner execution (`--runner auto|bun|vitest|jest|playwright`), parallel worker copies (`--jobs`), runtime test auto-resolution when `tests:` is omitted, `--json`, and `.tug/results.json`.
- `tug guard`: per-claim ratchet against `.tug/baseline.json` (closing `held -> undetermined` regressions), `--require-baseline` fail-closed mode, `TUG_SEED` holdout breaks (with symbol-scope widening and `.tug/disclosed.json` persistence), helper-diff invalidation, `--runner`, and `--comment <file>`.
- `action.yml`: composite GitHub Action (`uses: hajimism/tugtest@main`) wiring Bun setup, `tug audit --diff`, `.tug/baseline.json` cache, `tug check` + `tug guard` (`TUG_SEED`), and idempotent PR comment upsert.
- `tug check`: ledger rules 1–4, 6, and 7 (including `order:` verification, `fakes` contract binding `E104`, and append-only `decisions.jsonl` `E107`), reading `tug/*.yaml` (and legacy `confidence/*.yaml`).
- `tug ask` & `tug decide`: counterfactual human-intent loop backed by append-only `tug/decisions.jsonl`.

## Layout

- `src/`: the CLI (`src/cli.ts`) and everything it runs.
- `tests/`: `bun test`.
- `tug/`: dogfooded thin ledger for `tugtest` itself.
- `adr/`: decision records.
- `acceptance/`: acceptance runs against real projects (`acceptance/dek/` is dek `b5db9910`).

## Rules

- **Test first.** Write the failing test, then the code. A behaviour the README describes is done when a test shows it.
- **The README is the spec.** If the code and the README disagree, say which one is wrong; change the README in the same commit as the code when the design moves.
- **Only claim what was shown.** Keep verified behavior separate from roadmap items in `README.md` and `README.ja.md`.
- **Commits are Conventional Commits**, `!` for a breaking change.
- **Decisions go in `adr/`**: the command and its flags, `--json` shapes, the ledger's fields, the config, runtimes and dependencies, and anything breaking. Write one with `mise exec -- adrs new "Title"`, fill every section, and run `mise exec -- adrs doctor`. Never rewrite an accepted record; supersede it.

## Before you report work as done

Run what CI runs: `bunx biome ci .` (or `bunx --bun biome ci .`), `bun run typecheck` (or `bun --bun run typecheck`), `bun test`, and `mise exec -- adrs doctor`.
