# 実プロジェクトでの検証

[2026年12月の検証記録](https://github.com/hajimism/tugtest/blob/main/acceptance/practical.md)では dek の `a8da6ca` を起点に、`src/core` に関係するマージ以外の直近の修正20件を調べました。環境は macOS arm64、Bun 1.4.4 です。

- 対象とテストの指定なしで選択できたのは7件です。残り13件は選択が必要で、人手で選んだ場合の成否は測っていません。
- 7件のうち5件で検出力が向上しました。1件は新旧とも見逃し、1件は修正後のコードで親テストが通らず比較できませんでした。
- 向上した5件のうち2件は、後の版で位置の見直しが必要でした。

5/20 はこの標本と手順での割合です。一般的な欠陥検出率や現在の `--auto` の成功率の推定には使えません。

## プロセスをまたぐ検証

[以前の dek の検証](https://github.com/hajimism/tugtest/blob/main/acceptance/dek/README.md)では、子プロセスと Chromium を調べ、旧判定方式で11件すべてが期待結果と一致しました。標本の大きさと判定方式に注意してください。自分の環境ではまず[現在のデモ](/tugtest/ja/start/quickstart/)を試せます。
