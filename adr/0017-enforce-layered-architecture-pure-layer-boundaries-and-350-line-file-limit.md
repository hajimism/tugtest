# 17. Enforce layered architecture, pure-layer boundaries, and 350-line file limit

Date: 2026-12-13

## Status

Accepted

## Context

As `tugtest` grew from a prototype into a full seam-verification CLI (`audit`, `find`, `prove`, `guard`, `check`, `ask`, `decide`) supporting multiple test runners (`bun`, `vitest`, `jest`, `playwright`), all 18 source modules accumulated flat under `src/`. Several structural issues emerged:

- Pure AST/domain logic and filesystem/process I/O lived in the same files (for example, `probeExpression` alongside `Bun.serve` HTTP sinks, JUnit/Jest parsing alongside subprocess spawning, and ratchet comparison alongside git/filesystem orchestration).
- High-level command modules imported one another directly (`guard` → `prove` → `check`, `find` → `hotspots`), risking circular dependencies and making commands difficult to test or evolve independently.
- Shared primitives (`sha256`, `lineAt`, `UsageError`, `TargetError`, `git` subprocess helpers, `testFiles` discovery) were duplicated across multiple files.
- Several files exceeded 500–650 lines, mixing parsing, verification orchestration, and terminal/Markdown formatting in one module.

## Decision

Reorganize `src/` into a strict one-way layered architecture and enforce the boundaries automatically in CI:

1. **Eight-layer one-way DAG under `src/`**:
   - **Layer 0 `src/core/`**: shared domain types, errors (`UsageError`, `TargetError`), hashing, and text helpers. Imports no other layer.
   - **Layer 1 `src/infra/`**: external world adapters — git subprocesses (`git.ts`), isolated worktree copies (`worktree.ts`), and test file discovery (`test-discovery.ts`). Imports only `core/`.
   - **Layer 1 `src/ast/`**: pure TypeScript/JSX AST parsing, symbol resolution, template-script handling, break generation (`breaks.ts`, `order.ts`, `hidden.ts`), and probe insertion (`probe.ts`). Imports only `core/`.
   - **Layer 2 `src/runtime/`**: runner detection (`detect.ts`), subprocess execution (`runner.ts`), probe sinks (`probe-sink.ts`), pure report parsing (`report.ts`), and pure 2-run judgment (`judge.ts`). Imports only `core/`, `infra/`, `ast/`.
   - **Layer 2 `src/ledger/`**: ledger YAML schema (`schema.ts`), git historical ledger loading (`git-ledger.ts`), `.tug/` state persistence (`state.ts`), and append-only decision store (`decisions-store.ts`). Imports only `core/`, `infra/`, `ast/`.
   - **Layer 3 `src/engine/`**: shared seam-verification pipeline (`plan.ts`, `verify.ts`) used by both `prove` and `guard`. Imports `core/`, `infra/`, `ast/`, `runtime/`, `ledger/`.
   - **Layer 4 `src/commands/<name>/`**: one folder per CLI command (`audit`, `check`, `decisions`, `find`, `guard`, `prove`), separating pure analysis/ratchet logic, orchestration (`index.ts`), and presentation (`format.ts`). **Cross-command imports are forbidden.**
   - **Layer 5 `src/cli.ts`**: thin CLI entry point dispatching flags and arguments to `src/commands/*/index.ts`.

2. **Automated boundary enforcement (`tests/arch.test.ts`, `biome.json`, `tsconfig.json`)**:
   - `tests/arch.test.ts` parses every file under `src/` with `oxc-parser` (zero new dependencies) and fails `bun test` on: unknown layers, reverse or cross-command imports, any import cycle, I/O APIs (`node:fs`, `node:child_process`, `node:os`, `Bun.spawn*`, `Bun.serve`, `Bun.write`, `Bun.file`) in pure modules, direct `git` subprocess calls outside `src/infra/git.ts`, or any file in `src/` exceeding **350 lines**.
   - `biome.json` enforces `style.noRestrictedImports` on `src/core/**` and pure modules so violations appear immediately in editors and fail `biome ci`.
   - `tsconfig.json` enables `noUnusedLocals`, `noUnusedParameters`, and `exactOptionalPropertyTypes`.

## Consequences

- **Easier**: Reasoning about dependency direction, testing pure modules (`core/`, `ast/`, `report.ts`, `judge.ts`, `ratchet.ts`, `analyze.ts`, `rules.ts`, `candidates.ts`) without mocking I/O, adding new commands or runners without coupling to unrelated commands, and keeping every file readable under 350 lines.
- **More disciplined**: Shared logic needed by two commands must be intentionally promoted into `core/`, `infra/`, `ast/`, `runtime/`, `ledger/`, or `engine/` rather than imported across command folders.
- **Zero runtime overhead**: All enforcement runs at static lint, typecheck, and `bun test` time with no additional runtime dependencies.
