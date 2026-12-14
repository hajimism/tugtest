# 23. Bound automatic capture and replay unique structural anchors

Date: 2026-12-14

## Status

Accepted

## Context

Thirteen of twenty pinned fixes needed manual selection. Exact text anchors also rejected a formatting change and an unrelated CSS addition. A plausible name alone does not establish regression detection.

## Decision

Keep manual selection available. Add capture --auto with an explicit pair limit (default four) and search metadata in JSON v1. Names order work only. Measure the fix first and compare the parent when detected. Auto writes require one verified result after covering the complete selected set. Ambiguous or partial reports list individual witnesses and leave the ledger untouched.

For captured claims only, share a unique syntax-node locator between check and replay. Ignore offsets while keeping operators, identifiers and literal spelling. Allow a single multiline template text change to travel within the same template element if program structure and unique neighboring context still match. Preserve unrelated current lines. Record structural and template adaptations in evidence and the guard report. Bump the evidence policy to refresh caches. Keep the original capture digest and hand-authored seam semantics.

## Consequences

Search cost scales with candidate pairs and per-run time. Hints can miss relevant tests within a small budget. A verified pair need not represent an improvement. Structural matches still require live tests. Full extraction or overlapping edits require review. No automatic ledger rewrite or inferred rename.
