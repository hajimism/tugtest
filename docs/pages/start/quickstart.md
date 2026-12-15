# Catch your first regression

Orders of exactly 100 should ship free. Both tests below pass after the fix. Which one would fail if the bug came back?

```diff
- return total > 100 ? 0 : 5;
+ return total >= 100 ? 0 : 5;
```

## Run the experiment

Use Git and Bun 1.4 or later. The demo creates two commits in a temporary repository and cleans it up.

```sh
git clone https://github.com/hajimism/tugtest.git
cd tugtest
bun install --frozen-lockfile
bun run demo:capture
```

| Test | Fixed | Restore the old comparison |
|---|---|---|
| `shipping(101)` | Pass | Pass twice · survived |
| `shipping(100)` | Pass | Fail twice · detected |

The line `survived → detected` measures a gain. Read the printed YAML. It records the function, the exact comparison to restore and the test file. The demo then weakens the test back to 101. Ordinary tests pass, but `guard` blocks the regression. That block is the expected outcome.

## Where next?

Try `bun run demo` to find a missing notification check, or `bun run demo:split` to see a currency assertion hide a shipping regression. For your own project, [make tug available](/tugtest/start/install/) and [verify a fix](/tugtest/workflows/fix-a-bug/).
