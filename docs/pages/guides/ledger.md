# Write a ledger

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

Review the [field reference](/tugtest/reference/schema/) before adding custom breaks.
