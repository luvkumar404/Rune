# Rune

A terminal coding agent that uses Google Gemini to explore a project, propose changes, and run checks from your working directory.

[Local setup](#local-setup) · [Usage](#usage) · [Permissions](#permissions) · [Configuration](#configuration) · [Development](#development)

![Rune terminal showing a request to fix a failing test and progress through reading files, editing code, and running tests](rune.png)

## Objective

Rune helps you take a coding task from investigation to verification in one terminal session. You can ask why a test fails, review the proposed fix as a diff, and decide whether Rune can apply it and rerun the test.

## Tech stack

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-39763D?style=flat-square&logo=nodedotjs&logoColor=white)
![Google Gemini](https://img.shields.io/badge/Google%20Gemini-5046C8?style=flat-square&logo=googlegemini&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![Zod](https://img.shields.io/badge/Zod-294E80?style=flat-square&logo=zod&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-344A28?style=flat-square&logo=vitest&logoColor=B4F050)
![ESLint](https://img.shields.io/badge/ESLint-4B32C3?style=flat-square&logo=eslint&logoColor=white)
![Prettier](https://img.shields.io/badge/Prettier-20232A?style=flat-square&logo=prettier&logoColor=F7B93E)

| Area               | Technologies                                             |
| ------------------ | -------------------------------------------------------- |
| Runtime and CLI    | TypeScript, Node.js 20+, ECMAScript modules, Commander   |
| Terminal interface | React, Ink, cli-highlight                                |
| Model access       | Google Gemini, `@google/genai`, REST streaming for OAuth |
| Project tools      | Node.js filesystem and child processes, ripgrep, diff    |
| Tool integration   | Model Context Protocol (MCP) SDK, Zod, JSON Schema, Ajv  |
| Build and quality  | tsup, tsx, Vitest, ESLint, Prettier, GitHub Actions      |

## Core functions

| Task                            | What Rune does                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Explore a codebase              | Lists directories, finds files by pattern, searches text with ripgrep, and reads relevant code.         |
| Make a change                   | Reads existing files before editing, prepares a diff, and checks for concurrent changes before writing. |
| Verify a fix                    | Runs approved shell commands and uses the output to decide what to try next.                            |
| Manage longer tasks             | Tracks to-dos, summarizes older context, and saves conversations so you can resume them.                |
| Investigate a separate question | Delegates work to a separate conversation with the same project and permission rules.                   |
| Use external resources          | Fetches web pages and connects to MCP servers with permission checks.                                   |

## Local setup

### 1. Install prerequisites

Use Git, [Node.js](https://nodejs.org/) 20 or later with npm, and [ripgrep](https://github.com/BurntSushi/ripgrep#installation) on your PATH. Rune supports Windows, macOS, Linux, and WSL.

```sh
git --version
node --version
npm --version
rg --version
```

### 2. Clone and build

```sh
git clone https://github.com/luvkumar404/Rune.git
cd Rune
npm ci
npm run build
node bin/rune.js --help
```

**Try it offline** with `npm run demo`. A scripted model fixes a failing test in a temporary project, approves the diff, and runs the test again. This command regenerates [the demo recording](docs/demo.cast). To watch the existing recording, run `asciinema play docs/demo.cast`.

### 3. Connect Gemini

Get a key from [Google AI Studio](https://aistudio.google.com/apikey), then enter it at the masked prompt and check your sign-in status.

```sh
node bin/rune.js login --provider gemini
node bin/rune.js whoami
```

You can also set `GEMINI_API_KEY` in your shell or use a [local environment file](#environment-variables). Environment credentials take precedence over saved credentials.

### 4. Start a session

Run `node bin/rune.js` to work in the Rune checkout. To use the `rune` command in other repositories, link the build once from the checkout.

```sh
npm link
rune --version
```

Open a terminal in the project you want to work on, run `rune`, and try this first prompt.

> Find the test suite and explain how to run a single test. Leave the files unchanged.

On Windows, if PowerShell blocks script launchers, use `npm.cmd` and `rune.cmd`.

## Usage

The examples below assume you ran `npm link`. You can also replace `rune` with `node /path/to/Rune/bin/rune.js`.

```sh
# Start an interactive session
rune

# Run one task without interactive approval prompts
rune -p "Trace how the CLI handles a login request."

# List saved sessions for this project
rune --resume

# Continue a specific session using its ID
rune --resume <session-id>
```

Use **Ctrl+J** for a new line and **Ctrl+C** to cancel the current operation.

| Interactive command            | Action                                                         |
| ------------------------------ | -------------------------------------------------------------- |
| `/help`                        | Show available commands.                                       |
| `/init`                        | Generate a `RUNE.md` file with project instructions.           |
| `/model gemini:<model-id>`     | Switch to a Gemini model available to your account.            |
| `/cost`                        | Show token usage and estimated cost based on configured rates. |
| `/compact`                     | Summarize the conversation to free up context.                 |
| `/resume [id]`                 | List or restore a saved session.                               |
| `/login`, `/whoami`, `/logout` | Manage sign-in and check authentication status.                |
| `/clear`                       | Clear the conversation and to-do list.                         |
| `/exit`                        | End the session.                                               |

## Permissions

Rune allows project reads and searches by default. When a proposed action needs approval, review the diff or command before choosing a response.

| Key | Decision                                      |
| --- | --------------------------------------------- |
| `y` | Allow once.                                   |
| `s` | Allow the same action for this session.       |
| `a` | Save a global allow rule for future sessions. |
| `N` | Deny the action.                              |

File tools check that paths stay inside the project. **Shell commands run with your operating system permissions** and can affect files outside the project. Review a repository's `.rune/settings.json` before using it, especially its allowed commands and MCP servers.

In headless mode (`-p`), Rune denies actions that require a prompt. The `--yolo` flag automatically approves prompts. Explicit deny rules still apply.

## Configuration

Rune reads global preferences from `~/.rune/settings.json` and project preferences from `.rune/settings.json`. Project values override global values for settings such as the model and iteration limit. Permission lists combine across both files, and deny rules take priority.

For example, this project configuration allows the exact command `npm test`, asks before edits, and denies the exact command `git push`.

```json
{
  "maxIterations": 25,
  "maxOutputTokens": 4096,
  "compactThreshold": 0.8,
  "permissions": {
    "allow": ["bash(npm test)"],
    "ask": ["edit_file", "write_file"],
    "deny": ["bash(git push)"]
  }
}
```

A rule can match a whole tool or an exact scope. For example, `bash(git push)` does not match `bash(git push origin main)`.

Set `model` to `gemini:<model-id>` in settings or pass `--model gemini:<model-id>` for one run. The [model catalog](src/config/models.ts) defines the default model, context limits, and rates used for estimates.

### Environment variables

For local development, copy [.env.example](.env.example) to `.env` in the Rune checkout and fill in only the values you need. Keep credentials out of version control.

| Shell             | Copy command                  |
| ----------------- | ----------------------------- |
| PowerShell        | `Copy-Item .env.example .env` |
| macOS, Linux, WSL | `cp .env.example .env`        |

On Node.js 20.12+, Rune loads the file from its installation directory, even when launched in another project. On Node.js 20.6–20.11, run `node --env-file=.env bin/rune.js` from the checkout.

| Variable         | Purpose                                                             |
| ---------------- | ------------------------------------------------------------------- |
| `GEMINI_API_KEY` | Supply a Gemini key directly.                                       |
| `RUNE_ENV_FILE`  | Select another environment file from your shell.                    |
| `RUNE_HOME`      | Change the directory for settings, credentials, sessions, and logs. |

### Optional sign-in methods

- **Google browser login** — Set `RUNE_GOOGLE_CLIENT_ID` and `RUNE_GOOGLE_CLIENT_SECRET` from a [Desktop OAuth client](https://console.cloud.google.com/auth/clients). For Gemini access, set `RUNE_GOOGLE_CLOUD_PROJECT` to a quota project with the Generative Language API enabled and the required permissions. Run `rune login --provider google`.
- **GitHub device login** — Enable device flow for your OAuth app, set `RUNE_GITHUB_CLIENT_ID`, and run `rune login --device`. Set `RUNE_GITHUB_CLIENT_SECRET` if required for token refresh. GitHub provides account identity. Gemini still requires its own credentials.

### Local data

Rune stores credentials in `~/.rune/auth.json`, session transcripts in `~/.rune/sessions/`, and optional `--debug` events in `~/.rune/debug.log`. Use `rune logout gemini` to remove the saved Gemini credential. Unset any environment key separately.

Rune sends prompts and relevant tool results to Gemini. Local session files can contain project code and command output.

### MCP servers

Add an `mcpServers` object to your settings to expose additional tools. This example uses the repository's [test server](tests/fixtures/mcp-server.mjs) when running from the Rune checkout.

```json
{
  "mcpServers": {
    "local": {
      "transport": "stdio",
      "command": "node",
      "args": ["tests/fixtures/mcp-server.mjs"]
    }
  }
}
```

Rune also supports Streamable HTTP servers with `"transport": "http"` and a `url`. Connections and tool calls have separate permission checks. Keep sensitive headers out of shared settings.

## How Rune works

```mermaid
flowchart LR
    CLI[Terminal] --> Agent[Agent loop]
    Agent <-->|Prompts and tool requests| Gemini[Google Gemini]
    Agent --> Policy{Permission check}
    Policy -->|Allowed| Tools[Project, shell, web or MCP tools]
    Policy -->|Denied| Agent
    Tools -->|Results| Agent
    Agent --> Sessions[Local JSONL sessions]
    Agent -->|Progress and response| CLI
```

Start with [the CLI entry point](src/index.ts) to follow a request through the [agent loop](src/agent/loop.ts), [permission policy](src/permissions/policy.ts), and [tool registry](src/tools/index.ts). The [session store](src/session/store.ts) saves progress between runs.

## Development

| Command                          | Purpose                                                        |
| -------------------------------- | -------------------------------------------------------------- |
| `npm run dev`                    | Run the TypeScript entry point without rebuilding.             |
| `npm run typecheck`              | Check TypeScript types.                                        |
| `npm run lint`                   | Run ESLint.                                                    |
| `npm test`                       | Run the Vitest suite with local fixtures and mocked providers. |
| `npm run benchmark -- --dry-run` | Check benchmark fixtures without model calls.                  |
| `npm run build`                  | Compile the CLI into `dist/`.                                  |
| `npm pack`                       | Build a local npm package and print its filename.              |

[CI](.github/workflows/ci.yml) checks Node.js 20 and 22 on Linux and Windows. To install a packaged build locally, run `npm install -g ./rune-0.2.0.tgz` after `npm pack`, using the filename npm printed for your version.

## License

[package.json](package.json) declares Rune as `UNLICENSED`.
