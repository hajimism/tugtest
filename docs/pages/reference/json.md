# Read JSON v1

With `--json`, parse stdout as a single JSON document even on a nonzero exit. Progress goes to stderr. Use `--quiet` with find, prove and guard. Check `version` and handle `error` before reading command fields. For example, `tug help nonexistent --json` returns exit 2.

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

## Branch by command

- [capture](/tugtest/reference/capture/) — inspect `status`, `after`, `improved`, `search.attempts` and any `edits`. Only `written` confirms a write.
- [find](/tugtest/reference/find/) — inspect `failingFiles` and `targets[].candidates[].state` even on exit 0. An empty hotspot scan returns `targets: []`. For targets, `--propose` returns `yaml`, file output returns `proposed`.
- [audit](/tugtest/reference/audit/) and [check](/tugtest/reference/check/) — inspect `findings` and `problems` respectively.
- [prove](/tugtest/reference/prove/) — inspect `claims`. Exit 1 means at least one claim did not hold or execution failed. [guard](/tugtest/reference/guard/) — inspect `changes`, `witnessLosses`, `disclosed`, `adapted` and `reuse`.
- [ask](/tugtest/reference/ask/) returns `questions`. [decide](/tugtest/reference/decide/) returns `file` and `record`.

Read [help](/tugtest/reference/help/) for `groups`, `workflow` and command metadata, or [guide](/tugtest/reference/guide/) for agent rules. The [generated catalog](/tugtest/reference/cli.json) lists common keys. In that catalog `[]` marks arrays and `?` marks optional fields. Additional fields can occur. [Contract tests](https://github.com/hajimism/tugtest/blob/main/tests/json-contract.test.ts) exercise CLI examples.
