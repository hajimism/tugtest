# 25. Recognize unambiguous test title changes in diff audit

Date: 2026-12-15

## Status

Accepted

## Context

A title-only edit caused A201 to block a PR even when the assertion and inputs were unchanged. Treating every matching body as a rename could hide the deletion of one of two similar tests.

## Decision

Match active inline tests by source in `audit --diff`. Exclude only the literal title. Include the full static suite path and both sides of the title in the key.

A201 accepts a rename when each revision contains exactly one instance of that key and the replacement name is new in the file. Preserve the existing exit codes.

## Consequences

Unambiguous renames no longer need an exemption. Changing inputs, formatting the call, moving suites, dynamic titles, skips or ambiguous bodies can still require review. This comparison cannot establish behavioral equivalence. In particular, test filters may depend on the name.
