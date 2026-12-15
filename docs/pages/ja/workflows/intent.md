# 人に仕様を確認する

> 操作ログが出なくても保存は成功する。これは不具合？

`source: impl` の未決定の主張について、直近の `prove` の結果を使って質問を優先順に並べます。主張文とコードを確認し、質問先の参考に Git blame を使います。

```sh
tug ask --json
tug ask --format chat
```

## 回答を待つ

「保存に成功しても操作ログが出なかった場合、利用者にエラーを見せるべきですか」と聞き、テストが見逃した内容を添えます。人の回答があるまで記録しません。`questions` が空でも、新たな承認を得たことにはなりません。

この例の主張に対して Alice が実際に「任意の計測ログは欠けてもよい」と回答した場合、その言葉をそのまま記録します。

```sh
tug decide app/save#logs ignore --by alice --quote "任意の計測ログは欠けてもよい" --json
tug check --base origin/main
```

必須の挙動は `spec`、実装の不具合は `bug`、省ける詳細は `ignore`、主張の言い換えは `rewrite` と `--text`、判断できないときは `unsure` を選びます。`record` を確認し、判断とテストの変更を分けて報告します。追記は `decide` を使います。`tug/decisions.jsonl` の過去の行を書き換えると履歴比較で E107 になります。
