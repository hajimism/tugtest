# Use tug in your project

The npm package is private. Follow the [quickstart](/tugtest/start/quickstart/) through `bun install`. From the tugtest checkout, define this function for your current shell.

```sh
# bash / zsh
export TUG_HOME="$PWD"
tug() { bun "$TUG_HOME/src/cli.ts" "$@"; }
tug help --json
```

Change to the root of your TypeScript project and install its dependencies. Run `tug audit` to start with a static check. Agents running separate shells can replace `tug` with `bun /absolute/path/to/tugtest/src/cli.ts` in every command.

## Before executing tests

Use a trusted checkout and history. A temporary copy isolates edits, but tests and historical code run with your environment. Fetch the fix and parent for `capture` and the comparison ref for `--diff`. Replace `origin/main` throughout these guides with your project's base.

Check `tug help capture --json` for the installed options. The site tracks main. [Configure an agent](/tugtest/workflows/setup/) or [choose a runner](/tugtest/reference/runners/).
