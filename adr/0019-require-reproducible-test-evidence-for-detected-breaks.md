# 19. Require reproducible test evidence for detected breaks

Date: 2026-12-14

## Status

Accepted

## Context

ADR 0006 allowed a reproducible exception to establish detection. Returning early can make a test crash before its assertion. Even a test module that fails to load could count. Repeated display names also collide across files and nested suites. Separately, removing a whole return expression hid a more useful question in dek a8da6ca. Would bypassing just the color cleanup change a checked value?

## Decision

Supersede the detection rules of ADR 0006. Require at least one runner-reported assertion failure and identical multisets of non-timeout failures across two runs, keyed by file, structured test path and failure kind. Keep the time limits. A reported load failure or reproducible exception alone yields error. Mismatched signatures yield unstable. In find, continue past exception-only files to look for an assertion, then confirm the decisive file first. Show source locations, an example assertion witness for detected candidates and reasons for inconclusive results.

Generate a replace-call edit for a single non-spread input feeding member access. Parenthesize the input to preserve precedence. Keep JSON v1 fields and existing outcomes. Include a policy revision in guard fingerprints to re-evaluate older results.

## Consequences

An old held claim can block CI on upgrade. Check the reported test and assert the expected behavior explicitly. Custom runner messages may be unrecognized. A consistent assertion still cannot establish that the business requirement is correct. Additional transformations and continued searches after exceptions cost extra runs. The demo and historical replay document both the benefit and limits.
