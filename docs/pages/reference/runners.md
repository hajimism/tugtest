# Test runners

Bun 1.4+ runs tug itself. With `--runner auto`, imports from `bun:test`, `vitest`, `@playwright/test` or `@jest/globals` identify a test file's runner. Otherwise tug checks the nearest package's test script and dependencies, falling back to Bun. Install project runners locally and browsers required by Playwright.

```sh
tug find src/checkout.ts#submitOrder --runner vitest --tests tests/checkout --jobs 2 --timeout 2m
```

Use `--tests` to narrow a find scan. Inspect `failingFiles` before trusting reach. Run the same test in its package directory to diagnose setup errors. Lower `--jobs` if parallel copies compete for resources.

Bun, Vitest and Playwright use JUnit XML reports. Jest uses JSON. Exceptions, missing reports and timeouts can leave [insufficient evidence](/tugtest/concepts/evidence/).
