# Maintaining the documentation

Install Bun 1.4+, Node 24 and the root dependencies. From the repository root run

```sh
bun install --frozen-lockfile
cd docs
bun install --frozen-lockfile
bun run build
bun run preview --host 127.0.0.1 --port 4359
```

Open http://127.0.0.1:4359/tugtest/ for the production build with search.
For browser checks, install Chromium with `bunx playwright install chromium` and run
`node scripts/browser.mjs` while the preview is running. Pass a deployed base URL
ending in `/tugtest/` as the first argument to test production. Stop with `bun run preview stop`.

## Edit both languages

Write plain Markdown under `pages/` and `pages/ja/`. Use the same filenames, start
with one H1 and link to the correct locale under `/tugtest/`. Register new pairs
in `scripts/navigation.mjs`. Run `bun scripts/generate.mjs` after source edits if
using `bun run dev`. The site and agent mirrors share these sources.

Use seam / つなぎ目, break / 壊し方, claim / 主張, ledger / 台帳, witness / 検出したテスト.
Keep JSON labels in English. Distinguish examples from measurements and future work.

The generation script recreates `src/content/docs/` and `static/`. Do not edit those
directories. CLI usage, flags, examples, exit codes and key lists come from local
`tug help --json`. Maintain translated descriptions in `scripts/ja.mjs`. Check
changed English meanings against Japanese even if the flag names have not changed.

The build checks local links, anchors, language pairs, search coverage, CLI flags,
and machine-readable outputs. It runs the published fix workflow in a temporary Git repository. The Documentation workflow builds on PRs and
publishes `dist/` from main through GitHub Pages with GitHub Actions as the source.
