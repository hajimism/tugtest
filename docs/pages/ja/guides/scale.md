# CI の実行時間を抑える

テストファイルとテスト名の明示指定が同じなら、到達確認をまとめて実行します。壊し方ごとの検証は独立しています。guard では新しい検証結果を再利用することもできます。

## 実行方法を選ぶ

| 対象 | 設定 |
| --- | --- |
| 通常の主張 | 既定で条件を満たす結果を再利用します。 |
| テストを明示し、ローカルの静的 import だけで結果が決まる Bun の回帰 | `--incremental linux-bun-v1` または Action の `incremental-context: linux-bun-v1` で再利用を有効にします。 |
| 時刻、乱数、外部サービス、追跡できないデータに依存するテスト | 毎回 `tug guard --all` で検証します。 |

## 基準を作る

信頼できる main で、初回と定期検証には全件を実行します。

```sh
tug guard --all --incremental linux-bun-v1
```

成功した `.tug/guard.json` を `.tug/baseline.json` として保存します。PR で復元し、`--require-baseline` を付けます。[Action](/tugtest/ja/guides/action/) はデフォルトブランチへの push で guard が成功した場合に基準を更新します。

キーはコミットをまたいで維持します。CI イメージや環境変数など外部の条件が変わったら更新してください。静的解析だけでは結果の再現性を保証できません。

## 再検証した範囲を調べる

検証から24時間未満で条件の一致する `held` だけが対象です。再利用しても期限は延びません。

主張、テスト、間接的な依存ファイル、追跡対象の設定、ランタイム、タイムアウト、シードが変わると再検証します。動的 import や外部パッケージなどの依存を追えない場合も再検証します。

`guard --json` の `reuse.verified` は再検証件数、`reuse.reused` は再利用件数です。`reuse.reasons` は理由別の件数、`reuse.oldest` は再利用した中で判明している最古の検証日時です。

[規模別の計測](/tugtest/ja/evidence/performance/)と[実際の修正での検証](/tugtest/ja/evidence/results/)も参照してください。
