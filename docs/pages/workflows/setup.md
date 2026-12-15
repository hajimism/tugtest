# Set up your agent

[Make the CLI available](/tugtest/start/install/) in the agent's shell. No MCP server is needed. Ask the agent to run these from the target repository.

```sh
tug help --json
tug guide
tug guide --format skill
```

Review the output of `tug guide` and merge the relevant rules into your existing `AGENTS.md`. For a client supporting skills, save the skill output to a new `.claude/skills/tugtest/SKILL.md` after creating its directory. Preserve existing instructions. The generated CLI guide is in English.

## Give it a first task

> Check whether our last fix would be caught by its regression test. Preview only. Show me the inverse edit, the failing assertion, and what the old tests did. Stop if the intended behavior is unclear.

The agent should [verify the fix](/tugtest/workflows/fix-a-bug/) without writing a ledger. If there is no fix commit yet, [review the diff](/tugtest/workflows/review/). The workflow numbers in help are menu positions. Pick just the relevant task.

## Keep the context small

Use `tug help find --json` for one command. Read the [Markdown index](/tugtest/llms.txt), [agent instructions](/tugtest/agent-guide.md) or [CLI catalog](/tugtest/reference/cli.json) as needed. Prefer installed help if versions differ.
