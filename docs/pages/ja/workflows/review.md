# PR をレビューする

> CI は通っているけれど、どの変更を見逃す可能性がある？

比較元を取得します。`audit` は静的検査です。`find` は作業ツリーとテストコードが信頼できる場合に実行します。どちらも台帳は不要です。

```sh
tug audit --diff origin/main --json
tug find --diff origin/main --json --quiet
```

## 結果を切り分ける

1. `findings` で新しいスキップや検証の弱体化を調べ、[診断コード](/tugtest/ja/reference/diagnostics/)を確認します。同じファイル、同じ静的な階層でタイトル以外が一意に一致する改名は、同じテストとして扱える場合があります。
2. `targets[].candidates[].state` を読む前に `failingFiles` を確認します。終了コード0は探索完了です。対象が空なら未探索の箇所について何も言えません。
3. `unreached` ならテスト範囲とスキップ、`survived` なら利用者に必要な挙動かを確認します。`undetermined` はランナーの問題を切り分けます。`detected` は変更と検出したテストを示します。

## 対象を絞る

```sh
tug find src/checkout.ts#submitOrder --tests tests/checkout --propose --json --quiet
```

提案された `yaml` を確認してから[主張を保存します](/tugtest/ja/guides/ledger/)。仕様が不明なら[担当者に確認します](/tugtest/ja/workflows/intent/)。

> レビュー例 — 注文は保存されますが、領収メールを削除してもテストは通ります。必須なら[宛先と金額の検証](/tugtest/ja/workflows/strengthen/)を勧めます。
