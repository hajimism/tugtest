# Real project evidence

In a [December 2026 evaluation](https://github.com/hajimism/tugtest/blob/main/acceptance/practical.md), 20 recent non-merge fix commits touching dek's `src/core` were sampled at `a8da6ca` on macOS arm64 with Bun 1.4.4.

- Seven fixes allowed selection without specifying a target or test. The remaining thirteen required choices and were not manually scored.
- Five of those seven showed measurable improvement. One survived both suites. One parent suite failed on fixed code, preventing comparison.
- Two of the five improved cases needed anchor review at the later revision.

The fraction 5/20 describes this sample and selection procedure. It cannot estimate general defect detection or the current `--auto` search's success rate.

## Cross-process evidence

An [earlier dek run](https://github.com/hajimism/tugtest/blob/main/acceptance/dek/README.md) examined spawned processes and Chromium. It matched 11 of 11 expected outcomes under the earlier policy. The small fixture and policy matter. Try the [current demos](/tugtest/start/quickstart/) before drawing conclusions for your own suite.
