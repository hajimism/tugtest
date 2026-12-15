# Ledger schema

Read the [worked YAML example](/tugtest/guides/ledger/). Store `area` and a `claims` mapping in `tug/*.yaml`. A key like `validation#order` becomes `signup/validation#order` under `area: signup`. Legacy `confidence/*.yaml` and `joins` are supported.

## Claim fields

- `text` describes observable behavior. `source` begins with `spec`, `ticket`, `defect`, `commit`, `type`, `impl` or `decision`. Mark an inference as `impl`.
- `kind` defaults to `glue`. Both `glue` and `boundary` require seams. Other kinds are `unit` and `contract`. Optional `scope` is `unit`, `integration` or `e2e`.
- `tests` lists paths, optionally followed by ` > suite > name`. Omit it for runtime resolution by reach. `assumes` records assumptions. Bind `fakes` via `contract` or a contract claim's `against` list.

## Seams and retirement

Each entry in `seams` uses `in: file.ts#symbol` and a unique `code` snippet or `order: [first, second]` for a call swap. `breaks` lists replacement strings. `generate: false` limits verification to explicit replacements. Preserve historical capture identities and edits.

Move an obsolete key to `retired` with a `reason` and optionally `replaced-by`. Run `tug check --base origin/main` before `tug prove`. Check validates references and history. Prove runs tests and writes `.tug/results.json`.
