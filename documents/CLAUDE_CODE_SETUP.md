# Claude Code setup

Everything here is shared through Git. The aim is a small set that each earns its place.

## Once per computer

1. Install Node.js 22 or later, pnpm, Git and, if you like, the GitHub CLI (`gh`).
2. Install the language server with TypeScript 6. Version 7 does not work with it.

   ```bash
   npm install -g typescript-language-server typescript@6
   ```

3. In the repository, install the shared plugin. The settings only switch it on.

   ```bash
   claude plugin install typescript-lsp@claude-plugins-official --scope project
   ```

4. Start Claude Code in the repository, trust the folder, and approve the `context7` server when asked.

## Commands

| Command | Use |
| --- | --- |
| `/cs-status` | See progress and the next step |
| `/cs-spec`, `/cs-plan`, `/cs-build`, `/cs-verify`, `/cs-ship` | The five working steps of a feature |
| `/cs-approve` | Record a human approval. Claude cannot start it. |
| `/code-review` | Built in: look for bugs in a change |
| `/security-review` | Built in: use it for F02, F16, F17 and F18 |

## Skills that Claude loads by itself

| Skill | Loaded for |
| --- | --- |
| `analysis-fixture` | Engine tests with hand-written expected results |
| `ml-experiment` | Dataset, training and evaluation without data leakage |
| `srs-ieee-review` | SRS reviews and UML diagrams |

## Subagents

They review with fresh eyes and do not write product code. Coding stays in the main session, which already holds the spec and plan.

| Agent | Looks for |
| --- | --- |
| `spec-reviewer` | Gaps between SRS, spec and code |
| `engine-auditor` | False or missing links, using its own small test projects |
| `ml-auditor` | Data leakage and weak categories hidden by a good total |

## Hooks

| Hook | When | What it does |
| --- | --- | --- |
| `session-context` | A session starts | Tells Claude the current feature, status and next task |
| `spec-gate` | Before a file is edited | Blocks product code unless the feature's plan is approved |
| `typecheck` | Claude finishes a turn | Sends type errors back until they are fixed. Inactive until F01 adds the script. |

`spec-gate` checks Claude's editing tools. It does not see files written by a shell command, so pull request review remains the real gate. For a small repair after a feature has shipped, use a branch such as `raj/fix-rename-detection`.

## MCP servers and plugins

| Add | When | Why |
| --- | --- | --- |
| `context7` (MCP) | Now, in `.mcp.json` | Current documentation for libraries that changed recently, such as TypeScript 6, BullMQ and Better Auth |
| `typescript-lsp` (plugin) | Now | Exact definitions and references instead of text search |
| `pyright-lsp` (plugin) | F13 | The same for Python |
| `frontend-design` and `playwright` (plugins) | F20 | Better screens, and Claude can look at them in a browser |
| `security-guidance` (plugin) | F17 | Warnings while writing API and access code |

Install the later ones with the command in step 3, changing the name.

**Leave out:** workflow plugins such as `superpowers` or `feature-dev`, because they compete with the `/cs-*` steps. Database servers for PostgreSQL and Neo4j are not needed either, because Claude can use `psql` and `cypher-shell`. The `gh` command covers GitHub.
