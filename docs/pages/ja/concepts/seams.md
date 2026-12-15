# つなぎ目と壊し方

**つなぎ目**は、ある処理が別の処理に依存する場所です。例えば `checkout` が合計を計算し、`mail(amount)` に渡すところです。呼び出しを消すような具体的な変更を **壊し方** と呼びます。**プローブ** はテストがそこを通ったことを記録します。通っただけでは金額の検証まではわかりません。

`tug find` の動作：
1. 対象シンボル内のつなぎ目候補（副作用呼び出し、`const clean = normalize(raw)` のデータフロー呼び出し、分岐条件、代入、オブジェクトプロパティ引き渡し、戻り値、JSX props）を抽出。`console.log` や `logger.debug` などのノイズ呼び出しは自動除外し、モジュール境界のつなぎ目にはフラグを付けます。
2. 作業ツリーを汚さない隔離コピーに、ファイルシンク＋HTTP シンクの2系統プローブを埋め込み、`Bun.spawn` の子プロセスやブラウザ注入スクリプトまで到達を追跡します。
3. テストファイルごとのランナー（`bun` / `vitest` / `jest` / `playwright`、混在モノレポ対応）を自動判定し、実際に到達したテストファイルだけを並列（`--jobs N`）で実行して、壊しても落ちないつなぎ目を報告します。`--propose`（または `--propose-out <file>`）でそのまま `tug check` を通る `tug/<area>.yaml` を出力できます。

```bash
# 現在の PR の変更行にあるつなぎ目だけを引っ張る
tug find --diff origin/main

# git の fix コミット履歴から不具合の多い関数を優先して調べる
tug find --hotspots --top 5

# 特定の関数を直接調べる（大規模モノレポでは --tests や --runner で制御可能）
tug find src/checkout.ts#submitOrder --tests tests/checkout --runner auto --jobs 4

# 生き残った・未到達のつなぎ目から薄型台帳 YAML を自動生成
tug find src/checkout.ts#submitOrder --propose --area checkout --propose-out tug/checkout.yaml
```
