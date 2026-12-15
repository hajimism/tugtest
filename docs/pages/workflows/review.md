# Review a pull request

> Which changes could go unnoticed even though CI is green?

Fetch the base ref. Use `audit` for a static review. Run `find` only when the checkout and test code are trusted. Neither needs a ledger.

```sh
tug audit --diff origin/main --json
tug find --diff origin/main --json --quiet
```

## Triage the results

1. Inspect `findings` for newly skipped or weakened tests. Follow the [diagnostic code](/tugtest/reference/diagnostics/). A unique title-only rename in the same static suite and file can preserve the test identity.
2. Read `failingFiles` before interpreting `targets[].candidates[].state`. Exit 0 means the scan finished. Empty targets give no evidence about unscanned code.
3. For `unreached`, check the selected tests and skips. For `survived`, ask whether users rely on the omitted behavior. For `undetermined`, isolate the runner failure. For `detected`, name the specific edit and witness.

## Narrow the report

```sh
tug find src/checkout.ts#submitOrder --tests tests/checkout --propose --json --quiet
```

Review the proposed `yaml` before [keeping a claim](/tugtest/guides/ledger/). If the contract is unknown, [ask the owner](/tugtest/workflows/intent/).

> Example review — The order is saved, but removing the receipt email still passes. I recommend [checking the recipient and amount](/tugtest/workflows/strengthen/) if receipts are required.
