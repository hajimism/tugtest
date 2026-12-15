# コマンドの選び方

知りたいことに合わせて選びます。各コマンドは単独で使えます。手元で `tug` を実行するには[導入手順](/tugtest/ja/start/install/)を参照してください。

## 修正コミットがある

| 知りたいこと | コマンド |
| --- | --- |
| 同じバグが戻ったらテストで気づけるか | [capture](/tugtest/ja/reference/capture/) |
| 後の変更で検出力が落ちていないか | [guard](/tugtest/ja/reference/guard/) |

## PR の差分がある

| 知りたいこと | コマンド |
| --- | --- |
| 壊してもテストが通ってしまう箇所はどこか | [find](/tugtest/ja/reference/find/) |
| 検証が弱くなったりテストが削除されたりしていないか | [audit](/tugtest/ja/reference/audit/) |

## 台帳がある

| 知りたいこと | コマンド |
| --- | --- |
| 台帳の参照先や履歴に問題はないか | [check](/tugtest/ja/reference/check/) |
| 指定した主張をすべてテストで守れているか | [prove](/tugtest/ja/reference/prove/) |
| 人に確認が必要な仕様はどれか | [ask](/tugtest/ja/reference/ask/) |
| 回答をどう記録するか | [decide](/tugtest/ja/reference/decide/) |

## エージェントに使わせる

[help](/tugtest/ja/reference/help/) でコマンドやオプションを調べ、[guide](/tugtest/ja/reference/guide/) でリポジトリやスキル向けの手順を生成します。

`find` は見逃しがあっても正常終了します。自動化する前に [JSON の読み方](/tugtest/ja/reference/json/)で判断条件を確認してください。
