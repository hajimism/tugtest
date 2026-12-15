# GitHub Actions

台帳がある Bun プロジェクトで `.github/workflows/tugtest.yml` に保存します。ブランチ、ランナーの準備、依存関係の導入をプロジェクトに合わせます。本番では確認したコミットに Action を固定します。

```yaml
name: Regression checks
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: oven-sh/setup-bun@v2
      - run: bun install --frozen-lockfile
      - uses: hajimism/tugtest@main
        with:
          require-baseline: false
          comment: false
```

## 基準を作る

1. 信頼できるデフォルトブランチへの push で実行します。guard が成功すると結果が基準としてキャッシュされます。
2. 初回の成功後に `require-baseline: true` にします。基準の欠落や破損で検査が止まります。比較元の履歴も取得します。比較元に台帳がある、基準が存在する、または基準が必須の場合、最後の台帳を削除すると Action は停止します。

## 任意の設定

静的監査だけなら `guard: false` にします。

PR コメントは `comment` を有効にし、書き込み可能な環境で権限を付与します。フォークからの PR は読み取り専用の場合があります。

信頼できる実行に限り `seed` に `secrets.TUG_SEED` を渡します。未指定なら非公開の追加検証は省略されます。

## 入力の既定値

| 入力 | 既定値 |
| --- | --- |
| `base` | origin の PR 比較元または `origin/main` |
| `baseline` | `.tug/baseline.json` |
| `working-directory` | `.`（プロジェクトのルート） |
| `runner` / `jobs` | `auto` / `4` |
| `bun-version` | `1.4.4` |
| `audit`、`guard`、`comment` | `true` |
| `audit-strict`、`require-baseline` | `false` |
| `seed`、[incremental-context](/tugtest/ja/guides/scale/) | 未指定 |

## 出力

`audit-ok` と `guard-ok` は true、false、skipped のいずれかです。`comment-file` は生成されたレポートのパスです。[action.yml](https://github.com/hajimism/tugtest/blob/main/action.yml) と[任意の CI での手順](/tugtest/ja/concepts/ratchet/)も参照してください。
