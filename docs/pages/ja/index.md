# 一度直した不具合が戻ったら、今のテストで気づけますか？

tugtest は一時コピーで過去の不具合を再現し、TypeScript のどのテストが検出したかを記録します。後の PR でも同じ実験を繰り返せます。

## 目的から選ぶ

- Git と Bun で[送料無料の例を試す](/tugtest/ja/start/quickstart/)
- [エージェントを設定する](/tugtest/ja/workflows/setup/)、または `capture` で[修正を検証する](/tugtest/ja/workflows/fix-a-bug/)
- 台帳なしで `find` と `audit` を使い、[PR をレビューする](/tugtest/ja/workflows/review/)
- [CI で修正を守る](/tugtest/ja/guides/action/)、または[失敗の原因を調べる](/tugtest/ja/workflows/ci/)
- [JSON の仕様](/tugtest/ja/reference/json/)と[実プロジェクトでの検証結果](/tugtest/ja/evidence/results/)を読む
