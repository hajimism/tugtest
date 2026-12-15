# 最初の回帰を検出する

ちょうど100の注文も送料無料にします。修正後は下のテストがどちらも通ります。元のバグが戻ったとき、どちらが失敗するでしょうか。

```diff
- return total > 100 ? 0 : 5;
+ return total >= 100 ? 0 : 5;
```

## 実験する

Git と Bun 1.4 以上を使います。デモは一時リポジトリに2つのコミットを作り、最後に片付けます。

```sh
git clone https://github.com/hajimism/tugtest.git
cd tugtest
bun install --frozen-lockfile
bun run demo:capture
```

| テスト | 修正後 | 比較だけを戻した場合 |
|---|---|---|
| `shipping(101)` | 成功 | 2回成功 · survived |
| `shipping(100)` | 成功 | 2回失敗 · detected |

`survived → detected` は検出力の向上を示します。出力の YAML には関数、復元する比較式、テストファイルが記録されています。最後にテストの入力を101に戻すと、通常のテストは通りますが `guard` が回帰を検出して止めます。ここまで確認できれば成功です。

## 次に試すこと

`bun run demo` では通知の見逃しを、`bun run demo:split` では通貨の検証に隠れた送料の回帰を確認できます。自分のプロジェクトでは [tug の導入](/tugtest/ja/start/install/)後に[修正を検証](/tugtest/ja/workflows/fix-a-bug/)します。
