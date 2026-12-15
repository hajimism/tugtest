# guard が守る基準

主張には挙動と出典を書き、主張を台帳にまとめます。基準には主張ごとに過去の結果を保存します。一度検出した壊し方を見逃すようになったら止める仕組みがラチェットです。`prove` は今、対象が全件保持されるかを判定します。`guard` は基準との差を調べ、保存された過去の不具合は初回から検証します。

- **主張単位のラチェット**：基準で検出できていた壊し方が 2 回連続で生き残った場合、および以前 `held` だった主張が `undetermined`（timeout / 遅延 / 不安定 / ロード失敗）へ劣化した場合、CI を停止します。
- **非公開ホールドアウト破壊**：`TUG_SEED` とコードから決定的に選んだ壊し方を追加検証します（1行のつなぎ目で候補が 2 件未満なら外側の関数スコープへ自動拡張）。非公開の壊し方は標準出力には出さず、生き残ったものだけを PR コメントで開示し、同時に `.tug/disclosed.json` へ保存して手元の `tug prove` で再現できるようにします。
- **Fail-closed**：`--require-baseline` でベースライン欠落・破損時に黙って通るのを防ぎます。

任意の CI から直接実行する場合：

```bash
TUG_SEED="$CI_TUG_SEED" tug guard \
  --base origin/main \
  --baseline .tug/baseline.json \
  --out .tug/guard.json \
  --require-baseline \
  --comment .tug/comment.md
```
