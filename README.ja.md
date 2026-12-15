# tugtest

**一度直した不具合が戻ったら、今のテストで気づけますか？**

[ドキュメント](https://hajimism.github.io/tugtest/ja/) · [エージェントの設定](https://hajimism.github.io/tugtest/ja/workflows/setup/) · [CLI リファレンス](https://hajimism.github.io/tugtest/ja/reference/commands/) · [English](./README.md)

tugtest（`tug`）は Git に残る不具合を一時コピーで再現し、TypeScript のどのテストが検出したかを調べます。後の PR でも同じ不具合を検出できるか確認できます。

## 通っているテストでも回帰を見逃す

ちょうど100の注文も送料無料にします。

```diff
- return total > 100 ? 0 : 5;
+ return total >= 100 ? 0 : 5;
```

| テスト | 修正後 | バグを戻した場合 |
|---|---|---|
| `shipping(101)` | 成功 | 2回成功 · survived |
| `shipping(100)` | 成功 | 2回失敗 · detected |

今はどちらも通ります。以前の不具合に気づけるのは片方だけです。

## 試す

Git と Bun 1.4 以上が必要です。デモは一時リポジトリで動きます。npm パッケージは未公開です。

```sh
git clone https://github.com/hajimism/tugtest.git
cd tugtest
bun install --frozen-lockfile
bun run demo:capture
```

[自分のプロジェクトで使う](https://hajimism.github.io/tugtest/ja/start/install/)場合は信頼できる作業ツリーと履歴を用意してください。

## エージェントへの依頼例

> 直近の修正を回帰テストで検出できるか調べて。保存する前に、復元した変更と失敗したアサーションを見せてほしい。

```sh
bun src/cli.ts guide
bun src/cli.ts help --json
```

- `capture` で[修正を検証し](https://hajimism.github.io/tugtest/ja/workflows/fix-a-bug/)、[GitHub Actions](https://hajimism.github.io/tugtest/ja/guides/action/)で守る
- 台帳なしで `find` と `audit` を使って [PR をレビューする](https://hajimism.github.io/tugtest/ja/workflows/review/)
- [guard の失敗を調べる](https://hajimism.github.io/tugtest/ja/workflows/ci/)、または[人に仕様を確認する](https://hajimism.github.io/tugtest/ja/workflows/intent/)

[実証結果](https://hajimism.github.io/tugtest/ja/evidence/results/) · [適用限界と今後の計画](https://hajimism.github.io/tugtest/ja/evidence/limits/) · [Markdown 目次](https://hajimism.github.io/tugtest/ja/llms.txt)

## 開発

```sh
bunx biome ci .
bun run typecheck
bun test
mise exec -- adrs doctor
```

[ドキュメントのソースとビルド](./docs/README.md) · [設計判断](./adr/) · [MIT ライセンス](./LICENSE)
