# Seams and breaks

A **seam** is where one part depends on another. In `checkout`, calculating a total and sending it to `mail(amount)` are different responsibilities. A **break** is a concrete edit such as removing that call. A **probe** records whether a test reached it. Reach alone cannot tell you whether the amount was checked.

`tug find`:
1. Discovers seam candidates inside target symbols (effectful calls, dataflow calls like `const clean = normalize(raw)`, branch conditions, assignments, object property forwarding, return values, JSX props) while skipping arid logging calls (`console.log`, `logger.debug`, etc.) and flagging module-boundary seams.
2. Instruments an isolated temporary copy (your working tree is never touched) with dual file-sink + HTTP-sink probes so reach works across `Bun.spawn`, child processes, and browser-injected template scripts.
3. Detects each test file's runner (`bun`, `vitest`, `jest`, or `playwright` — including mixed monorepos), maps which test files actually reach each seam, then breaks reached seams in parallel (`--jobs N`) and reports which breaks survive unnoticed. With `--propose` (or `--propose-out <file>`), drafts a valid `tug/<area>.yaml` ledger directly.

```bash
# Pull on every seam touched in your current PR
tug find --diff origin/main

# Pull on seams in bug-prone hotspots from git fix history
tug find --hotspots --top 5

# Inspect a single function directly (optionally scoping test files or picking a runner)
tug find src/checkout.ts#submitOrder --tests tests/checkout --runner auto --jobs 4

# Draft a ready-to-check thin ledger from surviving / unreached seams
tug find src/checkout.ts#submitOrder --propose --area checkout --propose-out tug/checkout.yaml
```
