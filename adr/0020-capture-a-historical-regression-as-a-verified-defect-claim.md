# 20. Capture a historical regression as a verified defect claim

Date: 2026-12-14

## Status

Accepted

## Context

A generated mutation can expose a gap without showing whether a specific bug could return. A repair and its regression test provide a useful comparison. [Defects4J](https://github.com/rjust/defects4j) curates reproducible faults with triggering tests. [SWE-bench](https://www.swebench.com/original) distinguishes changes in test outcomes. We want a local workflow that preserves the observed failure after the original Git history is gone.

## Decision

Add `capture [--fix HEAD] [--target file#symbol] [--tests file] [--runner auto] [--timeout 120s] [--write] [--json]`. Require a single parent, one selected existing changed function and one changed or added test file. The selected function and test must still match the fix. Run historical code only from trusted repositories. Use project copies with the current environment, dependencies and surrounding code.

Restore the parent function text by replacing a unique syntax node when possible, otherwise the whole symbol. Test each available suite on clean fixed code, with reach instrumentation and twice on the inverse under ADR 0019. Verification requires the fixed tests to detect the edit. The old tests may detect, survive, lack reach or be absent. A failed baseline or inconclusive execution blocks writing. Only survived to detected establishes improvement.

Capture JSON v1 includes status, ok, fix, parent, target, tests, before, after, improved, witnesses, parentWitnesses, notes, testRuns, claim, ledger and written. Verified results also include yaml. Exit 0 for verified, 1 for insufficient evidence or execution error and 2 for usage, selection or output conflicts. Preview by default. Explicit writes create a new YAML file exclusively.

Reserve defects/fix-<12 hex>#<16 hex> IDs for this command. The suffix fingerprints the full fix ID, target and exact pair of snippets. Use one explicit ledger break with generation off. Test bindings and explanatory text may evolve. E108 reports drift. Guard replays every captured edit even without a baseline and blocks an unconfirmed edit. Independent holdouts cannot satisfy this check. Other claims retain the existing ratchet.

## Consequences

A focused capture usually needs eight test runs. Replaying every captured defect adds CI time. A changed anchor may require retirement and recapture. This is an exact local reversal within the current project, so helper removals and coupled changes can make a replay inconclusive. A stable assertion can concern another aspect of the change. Review the inverse and witness before committing. The fingerprint detects accidental edits and provides no authentication.
