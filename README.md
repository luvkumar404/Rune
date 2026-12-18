# mycli

A TypeScript terminal coding agent built around a streaming model and a permissioned tool loop. The initial implementation covers the foundations and agent core from [PRD.md](PRD.md).

## Getting started

Requirements are Node.js 20 or newer, npm, ripgrep (`rg` on your PATH), and an Anthropic API key.

```sh
npm install
npm run build
npm link
```

Set `ANTHROPIC_API_KEY` in your environment, then open a terminal in the project you want the agent to inspect.

```sh
mycli
```

During development, you can run `npm run dev -- -p "Explain this codebase"` from the mycli repository, or invoke the built CLI with `node /path/to/mycli/bin/mycli.js` from another directory.

## Usage

Type tasks in the interactive prompt, such as `Fix the failing tests`. The agent can search and read project files, propose exact edits, create files, and run commands. File edits display a unified diff before approval. Choose `y` to approve once, `s` for the session, `a` to save a rule, or `N` to deny.

```sh
mycli -p "Explain the project structure"
mycli --model anthropic:claude-sonnet-4-6
```

Headless mode (`-p`) applies permission rules without prompting. Actions that require approval are denied. `--yolo` explicitly enables automatic approvals, subject to deny rules.

Interactive commands include `/help`, `/clear`, `/model`, `/cost` (token counts), and `/exit`. Ctrl+C cancels the active turn.

## Configuration

Global settings are read from `~/.mycli/settings.json`. Project settings are read from `.mycli/settings.json` in the working directory. Project scalar settings override global ones, and permission rules are combined. Example:

```json
{
  "model": "anthropic:claude-sonnet-4-6",
  "maxIterations": 25,
  "maxOutputTokens": 4096,
  "permissions": {
    "allow": ["bash(npm test)"],
    "ask": [],
    "deny": ["bash(git push)"]
  }
}
```

Rules match a tool name or its exact scope, such as `edit_file(src/index.ts)` or `bash(npm test)`. Deny rules have precedence. Saved approvals are recorded in the global settings file. `MYCLI.md` in the project root provides additional instructions to the agent.

File tools enforce the project boundary, including symlink resolution, and require an up-to-date read before changing an existing file. Shell commands run as the current OS user with the project directory as their working directory. Approve commands and persistent rules with their full effects in mind.

## Development

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

The tests use a mocked provider and temporary files, so a provider key is unnecessary for the test suite.

The remaining PRD milestones include Gemini, account login and persisted credentials, Ink UI, persisted sessions and compaction, cost estimates, sub-agents, MCP, and release packaging.
