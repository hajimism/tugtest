# 自分のプロジェクトに導入する

npm は未公開です。[クイックスタート](/tugtest/ja/start/quickstart/)の `bun install` まで実行し、tugtest のルートで現在のシェルに関数を定義します。

```sh
# bash / zsh
export TUG_HOME="$PWD"
tug() { bun "$TUG_HOME/src/cli.ts" "$@"; }
tug help --json
```

対象の TypeScript プロジェクトのルートに移り、依存関係をインストールします。まず `tug audit` で静的検査を試せます。毎回別のシェルで動くエージェントは、以降の `tug` を `bun /絶対パス/tugtest/src/cli.ts` に置き換えてください。

## テストを実行する前に

信頼できる作業ツリーと履歴を使います。変更は一時コピーに隔離されますが、テストと過去のコードは現在の環境で動きます。`capture` には修正と親コミット、`--diff` には比較元の取得が必要です。例の `origin/main` はプロジェクトの比較元に置き換えます。

このサイトは main に追従します。手元のオプションは `tug help capture --json` で確認できます。[エージェントの設定](/tugtest/ja/workflows/setup/)や[ランナーの選択](/tugtest/ja/reference/runners/)に進みます。
