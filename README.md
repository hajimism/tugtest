# tugtest (`tug`)

**Pull on the wiring between your code's parts and prove your tests actually notice when it snaps.**

> **[日本語版 README (README.ja.md)](./README.ja.md)**

An AI coding agent can turn your test suite green by weakening an assertion, mocking the module under test, or editing the wrong branch — and traditional coverage or unit mutation tools miss wiring bugs across CLI processes, HTTP calls, and browsers.

**`tugtest`** (`tug`) is a seam-verification CLI for TypeScript (built on Bun and `oxc-parser`). Like an electrical *tug test*, it pulls on the **seams** where your parts connect — calls, dataflow transforms, branch guards, option forwarding, JSX props, and call ordering — and verifies that your tests genuinely notice when each seam breaks.

---

## Why tugtest?

| Failure mode | Line coverage | Unit mutation (Stryker) | **tugtest (`tug`)** |
| :--- | :---: | :---: | :---: |
| Test passes with zero / weak / tautological assertions | Misses | Partial (slow) | **`tug audit`** (`<1s`, AST-only) |
| AI deletes a test, adds `.skip`, or loosens `toEqual` -> `toBeDefined` in a PR | Misses | Misses | **`tug audit --diff origin/main`** |
| Test runs code inside a spawned CLI / browser / template script, never checks outcome | Shows covered | Cannot instrument across processes/browsers | **`tug find` / `tug prove`** (dual file + HTTP probes) |
| Test passes locally against visible mutations, but breaks in CI on unseen faults | — | Same mutations locally & in CI | **`tug guard`** (CI holdout breaks seeded by `TUG_SEED`) |
| Confidence silently degrades on a later PR (or turns into timeout/flakiness) | No ratchet | Threshold only | **`tug guard --require-baseline`** (per-claim ratchet) |

### Where `tugtest` fits alongside PBT and formal methods

Formal methods (TLA+, Quint, Alloy) and Property-Based Testing (PBT, e.g. `fast-check`) are great for the **1–15% core** where mathematical rigor pays off — complex state machines, concurrency, and pure calculation logic. Running them across an entire app is too heavy, and they still have a blind spot one layer outside: **the 80–90% of application code that simply wires parts together** (handlers, option forwarding, guards, call ordering, mocks).

`tugtest` is designed to pair with them rather than replace them:
- Keep **pure cores** separate from **I/O wiring** so pure logic is easy to PBT and wiring seams are sharp for `tug`.
- Don't try to put every function in a ledger — use `tug audit` / `tug find --diff` day-to-day, and pin only critical paths, `--hotspots`, and real bugs (`source: defect`) in `tug/*.yaml` so once a bug is fixed, `tug guard` ratchets it shut permanently.

---

## Progressive Adoption (Zero Config -> Ratchet)

You do **not** need a YAML ledger to start. Adopt one layer at a time:

### Layer 0 — Instant Test-Integrity Gate (`<1s`, zero test execution)

```bash
# Audit the whole test suite for test theater
tug audit

# Fail CI if a PR deletes tests, skips tests, weakens assertions, or weakens a ledger
tug audit --diff origin/main
```

Rules checked statically via `oxc-parser`:
- Whole-repo (`A101`–`A106`): zero-assertion tests, weak-matcher-only (`toBeDefined` / `toBeTruthy` / `not.toThrow`), literal tautologies (`expect(true).toBe(true)`), empty `catch {}` blocks, `.skip`/`.only`/`.todo`, and self-mocking (`mock.module` / `vi.mock` / `jest.mock` on the module under test).
- PR diff anti-tampering (`A201`–`A204`, error-level): deleted tests, newly skipped tests, weakened assertions, and ledger weakening (`generate: false` added or claim deleted without `retired:` reason).

### Layer 1 — Zero-Config Seam Discovery (`tug find`)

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

`tug find`:
1. Discovers seam candidates inside target symbols (effectful calls, dataflow calls like `const clean = normalize(raw)`, branch conditions, assignments, object property forwarding, return values, JSX props) while skipping arid logging calls (`console.log`, `logger.debug`, etc.) and flagging module-boundary seams.
2. Instruments an isolated temporary copy (your working tree is never touched) with dual file-sink + HTTP-sink probes so reach works across `Bun.spawn`, child processes, and browser-injected template scripts.
3. Detects each test file's runner (`bun`, `vitest`, `jest`, or `playwright` — including mixed monorepos), maps which test files actually reach each seam, then breaks reached seams in parallel (`--jobs N`) and reports which breaks survive unnoticed. With `--propose` (or `--propose-out <file>`), drafts a valid `tug/<area>.yaml` ledger directly.

### Layer 2 — Thin Ledger & Proof (`tug prove`, `tug check`)

When you find a critical invariant you never want broken silently, pin it in `tug/<area>.yaml` (`confidence/*.yaml` and legacy `joins:` remain supported). **`tests:` is optional** — omit it and `tug prove` automatically resolves covering test files from runtime reach.

```yaml
# tug/signup.yaml
area: signup

claims:
  validation#clear-on-fix:
    text: Fixing an invalid field clears its error
    source: defect "#412"
    seams:
      - in: src/form.ts#onChange
        code: validateField(field)

  validation#order:
    text: Input state updates before validation runs
    source: spec docs/signup.md#validation
    seams:
      - in: src/form.ts#onChange
        order: [setValue, validateField]
```

```bash
# Validate ledger rules (sources, seams, symbol/code/order existence, fake contracts, retirements, append-only decisions)
tug check --base origin/main

# Prove every claim (or narrow to specific claims) with 2-run confirmation
tug prove --jobs 4
tug prove signup/validation#clear-on-fix
```

### Layer 3 — CI Ratchet with Holdout Breaks (`tug guard` & GitHub Action)

Drop-in GitHub Action (`action.yml` at the root of `hajimism/tugtest`):

```yaml
# .github/workflows/tugtest.yml
- uses: hajimism/tugtest@main
  with:
    seed: ${{ secrets.TUG_SEED }}
    require-baseline: true
```

Or invoke `tug guard` directly in any CI:

```bash
# In CI with a repository secret TUG_SEED:
TUG_SEED="$CI_TUG_SEED" tug guard \
  --base origin/main \
  --baseline .tug/baseline.json \
  --out .tug/guard.json \
  --require-baseline \
  --comment .tug/comment.md
```

- **Per-claim ratchet**: Once a break is detected in the baseline, if it survives twice on a later PR — or if a previously `held` claim degrades to `undetermined` (timeout, slow, unstable, load failure) — CI fails.
- **Holdout breaks**: Seeded deterministically from `TUG_SEED` and seam code (widening to the enclosing symbol when a 1-line seam has fewer than 2 candidates). Hidden breaks are never printed to stdout; if one survives, it is disclosed in the PR comment **and** written to `.tug/disclosed.json` so developers can reproduce it locally with `tug prove`.
- **Fail-closed option**: `--require-baseline` prevents CI from silently passing when a baseline artifact is missing or corrupted.

### Layer 4 — Counterfactual Human Intent Loop (`tug ask`, `tug decide`)

When a claim has `source: impl` (inferred from code) and breaking its seam goes unnoticed, `tug ask` turns it into a concrete counterfactual question (with code context and `git blame` owner):

```bash
tug ask --format chat
tug decide app/save#logs ignore --by alice --quote "Best-effort telemetry; acceptable if dropped."
```

Decisions are appended to `tug/decisions.jsonl` (enforced append-only by `tug check` Rule 7 `E107`).

### Agent-Native CLI (AgentDX)

`tug` is designed for both humans and coding agents (Claude Code, Cursor, Codex, etc.) with zero MCP overhead:

```bash
# Discover every command, flag, workflow step, and exit code in one call
tug help --json
tug find --help

# Suppress stderr progress logs to keep agent context clean
tug find --diff main --json --quiet

# Generate ready-to-use onboarding docs or an Agent Skill for any repository
tug guide                                             # AGENTS.md / CLAUDE.md snippet
tug guide --format skill > .claude/skills/tugtest/SKILL.md
```

- **Strict stdout/stderr separation**: `--json` always prints pure `version: 1` JSON on stdout — including structured error envelopes (`{ version: 1, ok: false, error: { code, command, message, hint } }`) when arguments fail — while progress stays on stderr.
- **Deterministic exit codes**: `0` passed/held, `1` findings/unheld/regression, `2` usage/invalid arguments (with `Did you mean` suggestions).

---

## Commands Reference

| Command | Purpose |
| :--- | :--- |
| `tug audit [--diff <ref>] [--strict] [--json]` | `<1s` static test-integrity & PR anti-tampering gate |
| `tug find <file#symbol> \| --diff <ref> \| --hotspots [flags]` | Zero-config seam discovery, reach map, break scan, and `--propose` ledger drafting |
| `tug prove [claim...] [--runner auto\|bun\|vitest\|jest\|playwright] [--jobs N] [-q] [--json]` | Reach + break + 2-run confirmation for ledger claims (`.tug/results.json`) |
| `tug guard [--base <ref>] [--baseline <file>] [--require-baseline] [--runner ...] [--comment <file>] [-q] [--json]` | CI ratchet + `TUG_SEED` holdout breaks + `.tug/disclosed.json` |
| `tug check [--base <ref>] [--json]` | Ledger rules 1–4, 6, 7 (sources, seams, `order:`, fake contracts, retirements, append-only decisions) |
| `tug ask [--format chat\|json] [--json] [--limit N]` | Counterfactual questions for unconfirmed / surviving claims |
| `tug decide <id> <spec\|bug\|ignore\|rewrite\|unsure> --quote "<words>" [--json]` | Record human intent in append-only `tug/decisions.jsonl` |
| `tug guide [--format agents\|skill\|json] [--json]` | Print ready-to-paste `AGENTS.md`, `SKILL.md`, or JSON onboarding guide |
| `tug help [<command>] [--json]` | Show subcommand help or full machine-readable CLI schema v1 |

---

## Installation & Development

Requires **Bun >= 1.4.0**.

```bash
bun install
bun src/cli.ts --help
```

Run checks:

```bash
bunx biome ci .
bun run typecheck
bun test
mise exec -- adrs doctor
```

---

## What Has Been Verified vs. Roadmap

### Verified empirically and by automated tests
- `tug audit` catches zero-assertion, weak-only, tautology, empty-catch, skipped tests, self-mocks, and PR diff tampering (deleted/skipped tests, assertion weakening, ledger weakening) in milliseconds without executing tests.
- Dual file-sink + HTTP-sink probes track reach across same-process tests, spawned CLI subprocesses, template-string browser scripts, and mocked-`fetch` environments (file sink bypasses `fetch` when available).
- Multi-runner execution in `src/runtime/` (`--runner auto|bun|vitest|jest|playwright`) detects per-file runner and nearest subpackage `package.json` `cwd` in mixed monorepos, parses JUnit XML (Bun, Vitest, Playwright) and Jest `--json` output, and runs each runner group end-to-end.
- `tug find` and `tug prove` detect silent seam survivals across calls, dataflow assignments, branch conditions, object properties, returns, JSX props, and call ordering (`order:`), with parallel isolated copies (`--jobs N`), `--tests` scoping, and `--propose` / `--propose-out` thin ledger drafting validated by `tug check`.
- `tug guard` enforces per-claim regression ratchets (including closing the `held -> undetermined` loophole), deterministic `TUG_SEED` holdout breaks, `--require-baseline` fail-closed mode, and local reproduction of disclosed breaks via `.tug/disclosed.json`.
- Composite GitHub Action (`action.yml`, `uses: hajimism/tugtest@main`) wires Bun setup, `tug audit --diff`, `.tug/baseline.json` caching, `tug check` + `tug guard` with `TUG_SEED`, and idempotent PR comment updates.
- Real-world acceptance runs against `dek` (`b5db9910`, `acceptance/dek/`, 11/11 match against `truth.yaml`, 0 false holds) validated cross-process and Chromium browser reachability via template-string script probing.

### Not yet implemented (Roadmap)
- Public npm package publishing (`private: true` while the CLI stabilizes).
- Interactive TUI / HTML report viewer for large monorepo seam maps.
