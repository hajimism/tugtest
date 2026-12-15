# Guard performance

One [synthetic run](https://github.com/hajimism/tugtest/blob/main/acceptance/scale.md) on macOS arm64 with Bun 1.4.4 used four workers, no seed, one break per claim and ten claims per test file.

| Claims | Cold | Unchanged | Weaken one assertion |
|---|---|---|---|
| 100 | 1.184 s | 0.072 s | 0.419 s |
| 1,000 | 9.287 s | 0.209 s | 1.644 s |
| 10,000 | 161.059 s | 2.016 s | 10.802 s |

Unchanged runs executed zero tests. One edit invalidated ten claims. A shared helper could invalidate them all. Optimizations landed during measurement. These timings are indicative and exclude fixture creation. They do not predict CI latency for captured defects.

Reproduce from the checkout with `bun acceptance/scale.ts 100 1000 10000`. Read [reuse conditions](/tugtest/guides/scale/) first.
