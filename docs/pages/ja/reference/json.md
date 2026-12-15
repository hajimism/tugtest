# JSON v1 を読む

`--json` では終了コードが0以外でも標準出力を一つの JSON として読みます。進捗は標準エラーに出ます。find、prove、guard では `--quiet` で抑止できます。`version` と `error` を先に確認します。例として `tug help nonexistent --json` は終了コード2で次を返します。

```json
{
  "version": 1,
  "ok": false,
  "error": {
    "code": "USAGE_ERROR",
    "command": "help",
    "message": "unknown command \"nonexistent\".",
    "hint": "Run `tug help --help` to see usage and examples."
  }
}
```

## コマンドごとの判断

- [capture](/tugtest/ja/reference/capture/) は `status`、`after`、`improved`、`search.attempts`、`edits` を確認します。保存したかは `written` で確認します。
- [find](/tugtest/ja/reference/find/) は終了コード0でも `failingFiles` と `targets[].candidates[].state` を読みます。ホットスポットがなければ `targets: []` です。対象があれば `--propose` は `yaml`、ファイル出力は `proposed` を返します。
- [audit](/tugtest/ja/reference/audit/) は `findings`、[check](/tugtest/ja/reference/check/) は `problems` を確認します。
- [prove](/tugtest/ja/reference/prove/) は `claims` を確認します。終了コード1は未保持の主張または実行失敗です。[guard](/tugtest/ja/reference/guard/) は `changes`、`witnessLosses`、`disclosed`、`adapted`、`reuse` を確認します。
- [ask](/tugtest/ja/reference/ask/) は `questions`、[decide](/tugtest/ja/reference/decide/) は `file` と `record` を返します。

`groups`、`workflow`、コマンドの情報は [help](/tugtest/ja/reference/help/)、エージェント向け規則は [guide](/tugtest/ja/reference/guide/) で取得します。[自動生成の一覧](/tugtest/reference/cli.json)には主なキーを掲載しています。`[]` は配列、`?` は任意項目です。ほかの項目が加わることもあります。[契約テスト](https://github.com/hajimism/tugtest/blob/main/tests/json-contract.test.ts)で実行例を確認できます。
