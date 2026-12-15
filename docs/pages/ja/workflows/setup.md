# エージェントを設定する

エージェントのシェルで [CLI を使えるようにします](/tugtest/ja/start/install/)。MCP サーバーは不要です。対象リポジトリで次のコマンドを実行させます。

```sh
tug help --json
tug guide
tug guide --format skill
```

`tug guide` の内容を確認し、必要な規則を既存の `AGENTS.md` に統合します。スキル対応のクライアントでは、ディレクトリを作成後、スキル形式の出力を新規の `.claude/skills/tugtest/SKILL.md` に保存できます。既存の指示は残します。CLI が生成するガイドは英語です。

## 最初の依頼例

> 直近の修正を回帰テストで検出できるか、プレビューだけで調べて。元に戻す変更、失敗したアサーション、旧テストの結果を見せて。仕様が曖昧ならそこで確認してほしい。

台帳に保存せずに[修正を検証します](/tugtest/ja/workflows/fix-a-bug/)。修正コミットがまだなければ[差分のレビュー](/tugtest/ja/workflows/review/)から始めます。ヘルプの番号は表示順です。目的に合う作業だけ選びます。

## 必要な情報だけを読む

個別の仕様は `tug help find --json` で取得します。[Markdown 目次](/tugtest/ja/llms.txt)、[エージェント向け手順](/tugtest/agent-guide.md)、[CLI 一覧](/tugtest/reference/cli.json)も使えます。バージョンが異なる場合は手元のヘルプを優先してください。
