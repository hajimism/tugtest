# Choose a command

Start with the question you need to answer. These commands work independently. The [installation guide](/tugtest/start/install/) explains how to run `tug` from a checkout.

## With a fix commit

| Question | Command |
| --- | --- |
| Would the tests catch the old bug? | [capture](/tugtest/reference/capture/) |
| Did a later edit weaken that check? | [guard](/tugtest/reference/guard/) |

## With a diff

| Question | Command |
| --- | --- |
| What can I break without a test failing? | [find](/tugtest/reference/find/) |
| Did the PR weaken or remove tests? | [audit](/tugtest/reference/audit/) |

## With a ledger

| Question | Command |
| --- | --- |
| Do the references and history make sense? | [check](/tugtest/reference/check/) |
| Does every selected claim hold today? | [prove](/tugtest/reference/prove/) |
| What needs a human decision? | [ask](/tugtest/reference/ask/) |
| How do I record the reply? | [decide](/tugtest/reference/decide/) |

## For an agent

[help](/tugtest/reference/help/) lists the available commands and flags. [guide](/tugtest/reference/guide/) generates instructions for a repository or skill.

Read the [JSON contract](/tugtest/reference/json/) before automating exit-code handling. A successful `find` can still report gaps.
