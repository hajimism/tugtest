# Ask a human

> Saving works without the activity log. Is that a bug?

For undecided claims with `source: impl`, tug uses the last `prove` results to prioritize questions. Check the claim text and code snippet. Git blame can suggest whom to ask.

```sh
tug ask --json
tug ask --format chat
```

## Pause for a real answer

Ask “If saving succeeds but no activity log appears, should the user see an error?” Explain what the test missed. Stop until a human responds. An empty `questions` array gives no new authorization.

If Alice actually says “Best-effort metrics can be dropped” for this example claim, record those exact words.

```sh
tug decide app/save#logs ignore --by alice --quote "Best-effort metrics can be dropped" --json
tug check --base origin/main
```

Choose `spec` for required behavior, `bug` for an implementation defect, `ignore` for a dispensable detail, `rewrite` with `--text` to restate the claim, or `unsure` for uncertainty. Inspect `record` and report the decision separately from any test changes. Append only through `decide`. Editing earlier lines in `tug/decisions.jsonl` triggers E107 against history.
