# CI の実行時間を抑える

明示したテストの組み合わせと名前指定が同じなら、到達確認をまとめて実行します。壊し方ごとの検証は独立しています。通常の主張は既定で条件に合う結果を再利用します。保存した回帰については、テストを明示し、ローカルの静的 import だけで結果が決まる Bun プロジェクトでは、`tug guard --incremental linux-bun-v1` または Action の `incremental-context: linux-bun-v1` で再利用を有効にできます。

- キーはコミットをまたいで維持し、CI イメージや環境変数など外部の条件が変わったら更新してください。静的解析だけでは結果の再現性を保証できません。時刻、乱数、外部サービス、追跡できないデータに依存する場合は `tug guard --all` で毎回検証してください。
- 検証から24時間未満で条件の一致する `held` だけが対象です。再利用しても期限は延びません。主張、テスト、間接的な依存ファイル、追跡対象の設定、ランタイム、タイムアウト、シードの変更時や、動的 import、外部パッケージなどの依存を追えない場合は再検証します。
- 初回と定期検証には `tug guard --all --incremental linux-bun-v1` を使います。信頼できるメインブランチで成功した `.tug/guard.json` を `.tug/baseline.json` として保存し、PR で復元して `--require-baseline` を付けます。Action はデフォルトブランチへの push で guard が成功した場合に基準を更新します。
- `--json` の `reuse.verified` と `reuse.reused` は再検証件数と再利用件数、`reuse.reasons` は理由別の件数、`reuse.oldest` は再利用した中で判明している最古の検証日時です。[規模別の計測結果](https://github.com/hajimism/tugtest/blob/main/acceptance/scale.md)も参照してください。

[実用性の検証記録](https://github.com/hajimism/tugtest/blob/main/acceptance/practical.md)には、実際の修正20件での自動探索結果と、後の版での再現例を記載しています。
