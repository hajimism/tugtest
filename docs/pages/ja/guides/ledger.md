# 台帳を書く

二度と黙って壊れてほしくない重要仕様は `tug/<area>.yaml` に記録します（旧 `confidence/*.yaml` や `joins:` も後方互換で読めます）。**`tests:` は省略可能**で、省略時は実行時の到達マップから該当テストを自動解決します。

```yaml
# tug/signup.yaml
area: signup

claims:
  validation#clear-on-fix:
    text: 入力を直すと、その欄のエラーが消える
    source: defect "#412"
    seams:
      - in: src/form.ts#onChange
        code: validateField(field)

  validation#order:
    text: 入力値の反映後にバリデーションが走る
    source: spec docs/signup.md#validation
    seams:
      - in: src/form.ts#onChange
        order: [setValue, validateField]
```

```bash
# 台帳の規約検査（出どころ・つなぎ目・code/order 実在性・fake 契約・retired・decisions 追記限定）
tug check --base origin/main

# 全主張（または指定主張）を 2 回連続確認つきで証明
tug prove --jobs 4
tug prove signup/validation#clear-on-fix
```

独自の壊し方を足す前に[フィールド一覧](/tugtest/ja/reference/schema/)を確認します。
