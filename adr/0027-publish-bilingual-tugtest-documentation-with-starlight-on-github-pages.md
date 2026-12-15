# 27. Publish bilingual tugtest documentation with Starlight on GitHub Pages

Date: 2026-12-15

## Status

Accepted

## Context

The two READMEs mix installation, task guidance, proof semantics and reference tables. Agents need short, addressable instructions for deciding what to do after a result. Manually copying CLI options into two languages risks drifting from ADR 0026.

## Decision

Keep the READMEs as entry points. Maintain the product specification in English under `docs/pages/` and its Japanese counterpart under `docs/pages/ja/`, with the CLI reference generated from the same checkout's help. Update both languages with the implementation. Separate measured results, example conversations and roadmap items.

Build an isolated Astro and Starlight project using Bun for dependency installation and generation and Node 24 in CI for Astro. Generate static HTML, local Pagefind search, Markdown mirrors, language indexes, the CLI JSON catalog and the English CLI guide for GitHub Pages at `/tugtest/`. Check both languages and internal links with Cheerio. Use Playwright for browser smoke tests. Only a main-branch deployment job may publish the artifact.

## Consequences

Readers can switch languages in context. Agents can retrieve a single workflow or inspect local help without a website dependency. Contributors maintain translated explanations, regenerate after edits and run a separate documentation build. The site follows main, so installed CLI help takes precedence when versions differ. The root CLI dependencies, command behavior and JSON contracts stay unchanged.
