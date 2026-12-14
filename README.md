# tugtest

**Would your tests still catch a bug you already fixed?**

> **[日本語版 README (README.ja.md)](./README.ja.md)**

`tugtest` (`tug`) is a TypeScript CLI that replays a bug fix from Git and checks whether the regression test still catches it on later PRs. For code without a known fix, use `tug find --diff origin/main` to explore changes your tests might miss.

## Choose a command

| Task | Command | Related command |
| --- | --- | --- |
| Protect a fix | `capture` replays a bug from Git and checks detection | `guard` checks saved defects and regressions in CI |
| Explore a PR | `find` temporarily breaks changed code to reveal gaps | `audit` checks test and ledger edits statically |
| Inspect saved claims | `check` validates ledger references and history | `prove` runs selected claims or the entire ledger |
| Resolve intent | `ask` lists unresolved questions | `decide` records a human reply |
| Get help | `help` explains commands and flags | `guide` generates agent instructions |

Start with `tug capture --fix HEAD --auto` for a committed fix or `tug find --diff origin/main` for a PR. Use each command independently. A completed `find` scan exits 0 even when it finds gaps. `prove` requires every selected claim to hold. `guard` enforces historical replays and checks for losses against a baseline.

## Keep a regression test effective

Run this temporary project from the tugtest checkout with Bun 1.4+ and Git.

```sh
bun install --frozen-lockfile
bun run demo:capture
```

Orders of exactly 100 should ship free. The fix changes `> 100` to `>= 100`.

| Test input | Fixed code | Restore the old function |
| --- | --- | --- |
| 101, original test | Pass | Pass twice, regression missed |
| 100, boundary test | Pass | Assertion fails twice, regression caught |

At the end of the demo only the old test is restored. Ordinary tests pass, but `tug guard` blocks the loss of detection.

### Capture a fix in your project

Run from your project's root. Substitute `bun /path/to/tugtest/src/cli.ts` for `tug` when running from a checkout. Use trusted history. The command runs historical code and tests with your current environment.

```sh
tug capture --fix HEAD --auto
tug capture --fix HEAD --target src/order.ts#shipping --tests tests/order.test.ts --write
tug check && tug prove
tug guard
```

- Preview first. Select one existing changed function and one added or modified test file from a single-parent commit. Omit selectors when unambiguous. The selected function and test file must still match the fix.
- Only the function reverts to its parent text. Other code and dependencies stay current. Review the edit and failing test before using `--write`. It creates a new ledger without overwriting existing files.
- With `--json`, `improved: true` requires both test versions to pass on fixed code, two misses by the parent tests and two assertion failures by the fix tests on the inverse. A verified edit can also be saved when parent tests were absent, never reached the code or already caught it. Broken baselines and inconclusive runs prevent saving.
- By default, guard replays saved defects every time, including the first CI run. You can update test bindings and descriptions. E108 flags a mismatch between the ID and recorded edit or source. If a refactor invalidates the anchor, retire the old claim with a reason and provide a replacement.
- Multi-function reversals and automatic rename tracking are unsupported. See the [real fixes and negative control](acceptance/dek/README.md).

### When one fix changes two behaviors

Run `bun run demo:split`. One commit fixes free shipping at 100 and uppercases a currency code. Later, a test changes its input to 101. Restoring both bugs still fails the currency test, masking the missed boundary.

| Replay | Input 100 | Input 101 |
| --- | --- | --- |
| Both edits together | Both tests fail | Only currency fails. Guard warns against a baseline |
| Shipping alone | Shipping fails | Tests pass. Guard blocks |
| Currency alone | Currency fails | Currency fails |

```sh
tug capture --fix HEAD --split --json
tug capture --fix HEAD --split --write
tug check && tug guard --all
```

- When a preview or an `--auto` attempt reports `splitCount` of two or more, select that same function and test file with `--split`. Zero means no supported split was found. Omit `--auto` for this step.
- Only unique, disjoint binary/logical operator or literal value edits that together reconstruct the exact parent function qualify. Unsupported selections exit 2. Above the budget (four edits by default, configurable with `--limit`), exit 1 without running tests. Ordinary capture still replays the combined edit.
- Review each inverse and failing test in `edits[]`. Any unconfirmed edit exits 1 without saving. When all verify, `--write` creates one new file with a separate claim per edit. Overall `improved` requires a measured gain on every edit. Check the intended behavior yourself.
- Inspect `guard --json` for `witnessLosses[]` even on success. When a historical edit is still caught but a baseline assertion test name disappears, guard warns because a rename can look the same. Identical names can hide changes. On failed historical replays, use `changes[].replay` for the target, tests and previous witnesses, then recheck with `tug prove <id>`.

### Fixes touching several functions or tests

`tug capture --auto` ranks changed function/test pairs by name and file hints and checks up to four pairs sequentially. It excludes common test and fixture directories from automatic function selection. Only a confirmed detection by the fix tests triggers the parent comparison. Adjust the pair budget with `--limit 8`. Timeouts apply per invocation.

`--auto --write` requires a complete search and exactly one verified pair. Multiple verified pairs (`ambiguous`), an exhausted budget (`incomplete`), or no verified pair (`unconfirmed`) exit 1 without writing. Inspect `search.attempts` in `--json` for witnesses and `improved`, then narrow with `--target` or `--tests`. `before: skipped` means the parent comparison was omitted.

Saved defects can follow formatting changes when exactly one matching syntax node remains in the function. A multiline template edit can preserve unrelated additions when the surrounding lines still match. See `adapted` in `guard --json`. Duplicate matches and extracted logic require review. The ledger stays intact.

## Find missing assertions without a prior fix

```sh
bun run demo
```

A checkout test verifies the amount and the saved order. It passes even if you delete the email notification. Add one assertion, `expect(mail).toHaveBeenCalledWith(360)`, and run the same experiment again.

| What changed | Ordinary tests | Delete the notification |
| --- | --- | --- |
| Original test | Pass | `survived` |
| With the email assertion | Pass | `detected` twice |

The demo also replaces the calculation with a constant. That still passes because the test uses only one quantity. Try another input or a property test for the arithmetic.

## Reading the evidence

- **survived** means a test reached the code and still passed with a specific edit. Decide whether the behavior matters before adding an assertion.
- **unreached** means no successful probe recorded a hit in the selected tests. Check skipped files and test scope.
- **detected** requires a reported assertion failure twice, with matching file, suite path, test name and failure kind for each non-timeout failure. The terminal shows an example witness. Inspect individual edits and failures with `--json`.
- **undetermined** means the evidence was insufficient. A load failure or an exception alone cannot establish detection. Runner classification depends on reported types and messages.

**Upgrading guard** triggers revalidation until you save a baseline under the new policy. A previously held claim can now block CI. Run `tug prove` and inspect the failing test before updating your baseline.

The [dek replay](acceptance/dek/replay.ts) compares two versions of a real test against the same fixed code. Bypassing the single-input transformation in `Bun.stripANSI(input).split(...)` survived with the parent tests. The added color diagnostic test caught it twice. This measures one known regression. See the [protocol](acceptance/dek/README.md).

## Command examples

You can run `audit` and `find` without a ledger.

### Inspect test integrity with `audit`

```bash
# Audit the whole test suite for test theater
tug audit

# Fail CI if a PR deletes tests, skips tests, weakens assertions, or weakens a ledger
tug audit --diff origin/main
```

Rules checked statically via `oxc-parser`:
- Whole-repo (`A101`–`A106`): zero-assertion tests, weak-matcher-only (`toBeDefined` / `toBeTruthy` / `not.toThrow`), literal tautologies (`expect(true).toBe(true)`), empty `catch {}` blocks, `.skip`/`.only`/`.todo`, and self-mocking (`mock.module` / `vi.mock` / `jest.mock` on the module under test).
- PR diff anti-tampering (`A201`–`A204`, error-level): deleted tests, newly skipped tests, weakened assertions, and ledger weakening (`generate: false` added or claim deleted without `retired:` reason).

A201 accepts a title-only rename for an active inline test when the rest of the call matches uniquely in the same file and static describe path.

### Explore test gaps with `find`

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

### Validate the ledger with `check` and replay claims with `prove`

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

### Enforce regressions with `guard` and GitHub Actions

Bootstrap on a default-branch push with `require-baseline: false` before enabling the setting below. Audit-only projects can set `guard: false`. The Action blocks loss of the last ledger when the base shows a ledger, a baseline exists or a baseline is required. Fetch the base and install project dependencies before running the Action.

```yaml
# .github/workflows/tugtest.yml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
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

#### Scaling guard

Identical explicit test selections share a reach run. Each break still gets its own verification. For ordinary claims, guard reuses eligible results by default. For saved defects, opt in only for deterministic Bun suites with explicit tests and local static imports using `tug guard --incremental linux-bun-v1` or the Action input `incremental-context: linux-bun-v1`.

- Keep the context stable across commits and change it when external inputs such as the CI image or environment change. Static analysis cannot establish determinism. Use `tug guard --all` for suites that depend on clocks, randomness, services or untracked fixtures.
- Only matching `held` evidence under 24 hours old qualifies. Reuse preserves its original timestamp. Changes to claims, test files, transitive imports, tracked configuration, runtime, timeout or seed trigger fresh checks. Unsupported dependencies such as dynamic imports and third-party packages also trigger fresh checks.
- Start with `tug guard --all --incremental linux-bun-v1`. Promote a successful trusted main-branch `.tug/guard.json` to `.tug/baseline.json`. Restore it on PRs and add `--require-baseline`. Run the full command periodically. The Action promotes results on successful guard runs on default-branch pushes.
- In `--json`, inspect `reuse.verified`, `reuse.reused`, `reuse.reasons` and the oldest known reused verification time (`reuse.oldest`). See the [scale experiment](acceptance/scale.md).

The [practical evaluation](acceptance/practical.md) covers automatic selection on real fixes and the cost of maintaining text anchors after formatting.

### Resolve human intent with `ask` and `decide`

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
tug help find --json
tug find --help

# Suppress stderr progress logs to keep agent context clean
tug find --diff main --json --quiet

# Generate ready-to-use onboarding docs or an Agent Skill for any repository
tug guide                                             # AGENTS.md / CLAUDE.md snippet
tug guide --format skill > .claude/skills/tugtest/SKILL.md
```

Use `tug help --json` for the catalog. Both `tug help find --json` and `tug find --help --json` scope `commands` to `find`. The `groups` field organizes commands by task and `workflow` lists independent examples. Empty `find --hotspots --json` scans return `targets: []`. For scans with targets, `--propose --json` includes the draft in `yaml`. Omit `--json` for raw YAML.

- **Strict stdout/stderr separation**: `--json` always prints pure `version: 1` JSON on stdout — including structured error envelopes (`{ version: 1, ok: false, error: { code, command, message, hint } }`) when arguments fail — while progress stays on stderr.
- **Deterministic exit codes**: `0` passed/held, `1` findings/unheld/regression, `2` usage/invalid arguments (with `Did you mean` suggestions).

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
- Earlier acceptance runs under the previous detection policy against `dek` (`b5db9910`, `acceptance/dek/`, 11/11 match against `truth.yaml`, 0 false holds) validated cross-process and Chromium browser reachability via template-string script probing.

### Not yet implemented (Roadmap)
- Public npm package publishing (`private: true` while the CLI stabilizes).
- Interactive TUI / HTML report viewer for large monorepo seam maps.
