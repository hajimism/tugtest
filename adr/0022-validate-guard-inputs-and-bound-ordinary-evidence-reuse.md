# 22. Validate guard inputs and bound ordinary evidence reuse

Date: 2026-12-14

## Status

Accepted

## Context

Ordinary claims could be carried indefinitely after a change to a transitive test helper or holdout seed. A broken ledger could look empty on first use. The Action skipped guard after removal of the last ledger. An assertion about the string "timed out" could be reported as a timeout.

## Decision

Apply the dependency, freshness and held-state rules from ADR 0021 to ordinary claims as well. Keep a separate default context and continue replaying captured defects unless explicitly opted into reuse. Avoid reuse for apparent clock and random inputs. Reject ledger parse errors and invalid baseline envelopes. In the Action check for a previous ledger, an existing baseline or a baseline requirement before skipping guard. Prefer explicit assertion and timeout report types to message guesses. Explain replay failures separately from confirmed survivors while retaining the blocking status.

## Consequences

Older baselines and unsupported suites incur more fresh work. External inputs can still be missed, so use --all when in doubt. A shallow checkout without a baseline cannot establish previous ledger presence. Fetch base history for CI. A moved function can replay, but changes inside the literal anchor may require replacing the claim. The acceptance study documents the limits of unattended selection.
