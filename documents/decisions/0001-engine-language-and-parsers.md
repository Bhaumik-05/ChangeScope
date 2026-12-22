# 0001 — Engine language and parsers

**Status:** Accepted by the team on 22 December 2026 (SRS 3.0 §8.1)

## Decision

1. Write M02–M06 in TypeScript on Node.js 22 or later.
2. Pin `typescript` to version 6. Do not install `typescript@latest`.
3. Parse with `web-tree-sitter` and the `.wasm` files that ship inside the official grammar packages. Do not use the native `tree-sitter` package.

## Why

FR-11 relies on the TypeScript Compiler API, which runs on Node.js. A Python engine would need a second process for every semantic lookup.

Tested on 22 December 2026 with Node.js 22:

| Check | Result |
| --- | --- |
| `typescript@latest` (7.1.2) | The main entry no longer has `createProgram`. It is a rewrite with a different API. |
| `typescript@6` (6.0.3) | `createProgram` and the language service are present. |
| Native `tree-sitter` with all four grammar packages | `npm install` fails: the grammars ask for conflicting versions. |
| `web-tree-sitter` 0.27.3 with the same packages, using pnpm | Installs, and parses JS, JSX, TS, TSX, HTML and CSS. A broken file is flagged and does not crash. |
| TypeScript 6 reading files from memory | Resolved a call through a path alias from a TSX file to a TS file. The target project was never written to disk or executed. |

## Consequences

- No compiler toolchain is needed on Windows, macOS or Linux, because nothing native is built.
- Grammar files are loaded once at startup and reused.
- The VS Code and Claude Code language servers also need TypeScript 6. Version 7 has no `tsserver`.
- TypeScript 6 is an older line. Keep all compiler calls inside `packages/engine/src/resolve/` so a later move touches one folder.
