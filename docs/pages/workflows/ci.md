# Investigate a CI failure

> Guard stopped the PR. Find the lost check and explain how to restore it.

Restore the trusted baseline used by CI. Match the runner, dependencies and base ref. Preserve the failed report before rerunning locally.

```sh
tug guard --require-baseline --json --quiet
```

## Follow the evidence

- Missing or invalid baseline? Restore it from a successful default-branch run. Avoid promoting the failing PR's output.
- Read `changes[].replay`, the target, tests and `previousWitnesses`. Run `tug prove <id> --json --quiet` with the actual claim ID. Check skipped files, changed helpers and runner errors first.
- For a disclosed break use the recorded edit in `.tug/disclosed.json` when available. Never guess a private seed. Inspect `adapted` if formatting changed.
- Even on success, inspect `witnessLosses`. A rename may explain the warning. A different assertion can also mask the regression. Replay [individual edits](/tugtest/guides/split/).

## Verify the repair

Restore the missing assertion, run ordinary tests and repeat `prove` and `guard`. If the contract changed, [confirm intent](/tugtest/workflows/intent/) before retiring a claim.

> Example report — Changing 100 to 101 removed the shipping witness. Currency still failed on the combined edit. Restoring 100 detects the shipping edit independently.
