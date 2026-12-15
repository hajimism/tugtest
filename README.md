# tugtest

**Would your tests catch the bug you just fixed?**

[Documentation](https://hajimism.github.io/tugtest/) · [Agent workflows](https://hajimism.github.io/tugtest/workflows/setup/) · [CLI reference](https://hajimism.github.io/tugtest/reference/commands/) · [日本語](./README.ja.md)

tugtest (`tug`) checks TypeScript tests by replaying a real bug from Git in a temporary copy. See which assertion catches it, then keep that check working across pull requests.

## A passing test can miss a regression

Orders of exactly 100 should ship free.

```diff
- return total > 100 ? 0 : 5;
+ return total >= 100 ? 0 : 5;
```

| Test | Fixed | Bring back the bug |
|---|---|---|
| `shipping(101)` | Pass | Pass twice · survived |
| `shipping(100)` | Pass | Fail twice · detected |

Both tests pass today. Only one notices the old bug.

## Try it

Use Git and Bun 1.4+. The demo runs in a temporary repository. The npm package is still private.

```sh
git clone https://github.com/hajimism/tugtest.git
cd tugtest
bun install --frozen-lockfile
bun run demo:capture
```

[Use tug in your own project](https://hajimism.github.io/tugtest/start/install/) with a trusted checkout and history.

## Give your agent a task

> Check whether the last fix would be caught by its regression test. Show me the edit you restored and the assertion that failed before saving anything.

```sh
bun src/cli.ts guide
bun src/cli.ts help --json
```

- [Verify a fix](https://hajimism.github.io/tugtest/workflows/fix-a-bug/) with `capture` and protect it with [GitHub Actions](https://hajimism.github.io/tugtest/guides/action/).
- [Review a PR](https://hajimism.github.io/tugtest/workflows/review/) with `find` and `audit` without a ledger.
- [Investigate a guard failure](https://hajimism.github.io/tugtest/workflows/ci/) or [ask a human](https://hajimism.github.io/tugtest/workflows/intent/) about intent.

Read the [evidence and limitations](https://hajimism.github.io/tugtest/evidence/results/), [roadmap](https://hajimism.github.io/tugtest/evidence/limits/) or [Markdown index](https://hajimism.github.io/tugtest/llms.txt).

## Development

```sh
bunx biome ci .
bun run typecheck
bun test
mise exec -- adrs doctor
```

[Documentation source and build](./docs/README.md) · [Decisions](./adr/) · [MIT license](./LICENSE)
