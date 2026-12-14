# 21. Share reach runs and opt into bounded evidence reuse

Date: 2026-12-14

## Status

Accepted

## Context

A growing ledger repeats clean reach runs for identical test selections. Replaying historical defects on every PR also scales with the entire ledger. A diff alone misses changes to transitive assertion helpers.

## Decision

Group reach by ordered explicit test selections, including name filters. Isolate each group’s probes and keep independent break runs and confirmation rules. Skip worker copies when no work remains.

Keep historical replay as the default. Add guard --incremental <context> and the optional Action input incremental-context. For explicit Bun tests, match claim fingerprints and a digest of static local dependencies, configuration, runtime, seed, timeout and caller context. Recheck unsupported inputs. Reuse only held results for less than 24 hours from original execution. The --all flag forces verification even when recording new fingerprints.

Add optional inputs and verifiedAt fields to baseline claims and a reuse summary to guard JSON v1 with verified, reused, reasons and optional oldest. Promote successful guard results only on default-branch pushes in the Action.

## Consequences

Shared tests invalidate together. Large shared dependencies and expired baselines can still require full runs. Users must ensure deterministic tests and rotate context for external changes. Static analysis cannot prove that assumption. Periodic full runs limit drift. The scale experiment compares incremental outcomes with forced replay including a weakened assertion.
