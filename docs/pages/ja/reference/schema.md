# 台帳のフィールド

[記入例](/tugtest/ja/guides/ledger/)に沿って `tug/*.yaml` に `area` と `claims` のマッピングを書きます。`area: signup` の `validation#order` は `signup/validation#order` になります。旧形式の `confidence/*.yaml` と `joins` も読めます。

## 主張の項目

- `text` は観測できる挙動です。`source` の先頭は `spec`、`ticket`、`defect`、`commit`、`type`、`impl`、`decision` のいずれかです。実装からの推測は `impl` にします。
- `kind` の既定は `glue` です。`glue` と `boundary` はつなぎ目が必須です。ほかに `unit` と `contract` があります。任意の `scope` は `unit`、`integration`、`e2e` です。
- `tests` はパスの一覧で、必要なら ` > suite > name` を足します。省略時は実行時の到達で解決します。`assumes` は前提です。`fakes` は `contract` または契約の主張の `against` に結び付けます。

## つなぎ目と廃止

`seams` の各要素は `in: file.ts#symbol` に加えて、一意な `code` または呼び出し順を入れ替える `order: [first, second]` を使います。`breaks` は置換文字列の一覧です。`generate: false` なら明示した置換のみを検証します。過去の回帰の識別子と復元内容は維持します。

廃止するキーは `retired` に移し、`reason` と任意の `replaced-by` を記載します。`tug check --base origin/main` で参照と履歴を検査し、`tug prove` でテストを実行します。結果は `.tug/results.json` に残ります。
