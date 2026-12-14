# 18. AgentDX CLI contract: subcommand help, machine schema, JSON error envelope, quiet mode, and guide

Date: 2026-12-14

## Status

Accepted

## Context

`tugtest` dropped its MCP server in favor of a pure CLI + `--json` interface so coding agents (Claude Code, Cursor, Codex, etc.) and CI scripts can invoke `tug` directly via the shell. Auditing the CLI from a first-time agent's perspective revealed several friction points:

- Subcommand help flags (`tug <command> --help` / `-h`) failed with exit code 2 (`Unknown option '--help'`), breaking the standard CLI discovery loop.
- Top-level `--help` lacked the recommended workflow sequence, exit-code contract, and stdout/stderr I/O guarantees.
- Passing `--json` on a failing invocation (unknown command, invalid arguments, bad target) emitted plain text to stderr and left stdout empty, breaking JSON-only callers.
- `tug decide --json` omitted `version: 1`, unlike all other commands.
- Long-running commands (`find`, `prove`, `guard`) always streamed progress lines to stderr with no `--quiet` (`-q`) switch to save agent context tokens.
- Adopting repositories had no single-command way to generate onboarding instructions (`AGENTS.md` snippet or Agent Skills `SKILL.md`) for their agents.

## Decision

Standardize the `tug` CLI around a single self-describing AgentDX contract defined in `src/core/help.ts` and `src/core/guide.ts`:

1. **Universal help & machine-readable schema**:
   - Support `-h`, `--help`, `-V`, `--version`, `tug help [<command>]`, and `tug <command> --help|-h` across every subcommand (exit 0).
   - `tug --help` documents the 6-step workflow, commands, global options, stdout/stderr contract, and exit codes (`0`, `1`, `2`).
   - `tug help --json` returns the full `version: 1` CLI schema (workflow, exit codes, I/O contract, every command's usage, options, examples, and JSON keys).
   - Unknown commands suggest the closest command via edit distance (`Did you mean \`tug <cmd>\`?`).

2. **Consistent `version: 1` JSON and structured JSON error envelope**:
   - `tug decide --json` includes `version: 1` alongside `file` and `record`.
   - Whenever `--json` is present and an error occurs (unknown command, usage/argument error, or internal error), stdout receives `{ version: 1, ok: false, error: { code, command?, message, hint } }` with exit code `2` (usage/unknown command) or `1` (internal error).

3. **Token-efficient `--quiet` (`-q`) mode**:
   - `tug find`, `tug prove`, and `tug guard` accept `-q` / `--quiet` to suppress progress logs on stderr while leaving stdout untouched.

4. **Built-in agent onboarding (`tug guide`)**:
   - `tug guide` prints a concise Markdown guide for `AGENTS.md` / `CLAUDE.md`.
   - `tug guide --format skill` prints an Agent Skills `SKILL.md` with YAML frontmatter (`name: tugtest` and a trigger-rich `description` field).
   - `tug guide --json` (or `--format json`) emits the machine-readable `version: 1` workflow and rules.

## Consequences

- **Easier**: Any coding agent can discover the entire CLI in one command (`tug help --json` or `tug <cmd> --help`), parse both success and error responses reliably under `--json`, silence noisy progress output with `-q`, and onboard into a target repo with `tug guide --format skill`.
- **More disciplined**: Adding or changing any CLI command or flag updates `src/core/help.ts`, which keeps human help, `tug help --json`, and `tests/cli.test.ts` / `tests/json-contract.test.ts` permanently synchronized.
