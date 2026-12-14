# 24. Verify individual edits in compound fixes and report lost assertion witnesses

Date: 2026-12-15

## Status

Accepted

## Context

One inverse can undo two behaviors. Removing the boundary assertion still leaves the currency assertion failing, so the combined edit stays detected. Remembering only test names would also penalize renames.

## Decision

Extend ADRs 0020 and 0023. A selected pair and each auto attempt expose `splitCount` in JSON v1. Zero means no supported decomposition was found. The default still measures the combined edit.

Use `capture --split` on one pair, without `--auto`. Match equal AST node sequences inside the selected symbol. Accept two or more disjoint, uniquely located literal value or binary/logical operator changes only if applying all inverses reconstructs the exact parent symbol. Refuse unsupported selection with exit 2. Above `--limit` (default 4), return incomplete with zero runs, no edits and exit 1.

For each part, hold the other changes fixed and use the normal capture evidence policy. JSON v1 returns `edits[]` containing claim, code, replacement, verified, improved, before, after, witnesses, parentWitnesses, notes and testRuns. Aggregate improved requires improvement on every part. Return verified and exit 0 only when all verify. Otherwise return unconfirmed and exit 1. A successful explicit write creates one new YAML file with one existing-format defect claim per part. Never save a partial result.

Guard compares only detected historical ledger edits against a baseline. Return `witnessLosses[]` with id, lost and current assertion test names as advisory evidence. For failed historical replays add `changes[].replay` with target, tests, outcome and previousWitnesses. No new exit codes or holdout details.

## Consequences

Each part can require eight test runs. Individual replays can expose a masked failure even inside one test. Syntactic isolation does not guarantee semantic independence. Changed names may warn and identical names may obscure witness changes. Adjacent refactors, repeated anchors or unsupported edits can prevent splitting. Existing claims remain usable.
