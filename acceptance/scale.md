# Guard scaling experiment

Run `mise exec -- bun acceptance/scale.ts 100 1000 10000` from the repository root. Each size creates a temporary Git repository, one function per file, one explicit break per claim and ten claims per Bun test file. Four workers run without a holdout seed. The benchmark times each CLI invocation through JSON parsing, excluding fixture creation.

| Claims |      Cold | Unchanged | One weaker assertion | Forced full after weakening |
| -----: | --------: | --------: | -------------------: | --------------------------: |
|    100 |   1.184 s |   0.072 s |              0.419 s |                     1.161 s |
|  1,000 |   9.287 s |   0.209 s |              1.644 s |                     8.839 s |
| 10,000 | 161.059 s |   2.016 s |             10.802 s |                   156.810 s |

Single development run on macOS arm64 with Bun 1.4.4. Worker copy and scratch cleanup optimizations landed during measurement. Treat times as indicative. A separate 100-claim full replay on the same fixture before and after optimization took 14.544 s at 4b411a5 and 1.092 s after optimization by guard's internal timer. Both reported identical changes, with 300 and 210 test runs respectively.

The clean function returns 1 and the break returns 0. Replacing one equality check with a nonnegative check lets that break survive. Both incremental and forced runs must exit 1. The script compares claim IDs, states, reach, break outcomes and failure names and kinds. It also checks warm results against the initial all-held baseline.

Unchanged runs execute zero tests. The edit invalidates ten claims sharing a file, requiring one reach and twenty break runs at every size. Forced replay takes 21,000 runs at 10,000 claims. Reading the ledger, checking dependencies, copying files for workers and writing reports still cost time. A shared helper edit could invalidate every claim.

These are synthetic ledger entries. Captured defects have separate integration coverage. Real CI costs also depend on runner startup, dependency fan-out, generated and hidden breaks, cache restoration and the rest of the workflow.
