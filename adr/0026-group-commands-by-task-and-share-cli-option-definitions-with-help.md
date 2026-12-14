# 26. Group commands by task and share CLI option definitions with help

Date: 2026-12-15

## Status

Accepted

## Context

The six-step onboarding flow in ADR 0018 omitted capture. Find accepted flags absent from help. JSON clients received raw YAML for inline drafts and no output for an empty hotspot scan.

## Decision

Update the discovery contract in ADR 0018. Preserve the ten flat command names. Pair capture and guard, find and audit, check and prove, ask and decide, help and guide. Use the same option records for parsing and help. Reuse task examples in help and agent guides.

Keep schema version 1. Add groups and a task per workflow entry. Step numbers indicate display order. Each option exposes name, type and group alongside flag and description, plus short, multiple and default when set in the parser. Both help entry points accept JSON. A command target restricts the commands map. Version with JSON returns version, name and cliVersion. Reject extra positional arguments to help and decide.

A completed find scan with no hotspots returns the empty scan shape in JSON. Validate execution settings before selection. Inline proposal JSON includes yaml for scans with targets. File proposals retain proposed.

## Consequences

CI can keep using the same commands. Callers relying on undocumented output must omit --json for raw YAML or omit the command target to fetch the entire help catalog. Clients can distinguish discovery from a CI gate and inspect a single command without loading every flag.
