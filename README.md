# rune

A permissioned terminal coding agent that works directly in your project directory. Describe a task in natural language, watch Claude or Gemini inspect your code, approve proposed changes, and let the agent verify its work using local tools.

**Version:** 0.2.0 · **Runtime:** Node.js 20+ · **Platforms:** Windows, macOS, Linux, and WSL

## Features

- **Agentic coding:** multi-step bug fixes, code exploration, refactoring, file editing, and test execution.
- **Two model providers:** streaming Anthropic Claude and Google Gemini with runtime model switching.
- **Terminal sign-in:** API key validation and storage, Google browser OAuth with PKCE, and GitHub device-code login.
- **Permissioned tools:** read-before-write enforcement, project path validation, unified diffs, and per-action or persistent approvals.
- **Interactive terminal UI:** Ink-rendered Markdown, highlighted code, command history, multiline prompts, task lists, and live usage information.
- **Long-running sessions:** cancellation, resumable JSONL transcripts, automatic context compaction, and model cost estimates.
- **Extensibility:** MCP connections over stdio or Streamable HTTP, delegated agent conversations, and permission-gated web fetching.
- **Headless execution:** run a single task from scripts or CI with explicit permission rules.

## Download and installation

### Option 1: Install the npm package from a local tarball

Download or locate the [rune-0.2.0.tgz](rune-0.2.0.tgz) build artifact. From the directory containing the file, run:

```sh
npm install -g ./rune-0.2.0.tgz
rune --version
rune
```

The package can also be generated locally with `npm pack`. Public installation from the npm registry will become available after the package is published.

To uninstall the globally installed CLI, run `npm uninstall -g rune`.

### Option 2: Set up from source

Install [Node.js](https://nodejs.org/) 20 or later (npm is bundled with Node.js) and [ripgrep](https://github.com/BurntSushi/ripgrep). Make sure `node`, `npm`, and `rg` are available on your PATH.

Download or extract the project source, then open a terminal in the directory containing `package.json`:

```sh
node --version
npm --version
rg --version
npm ci
npm run build
npm link
rune --version
```

Alternatively, install the local package globally with `npm install -g .`, or run it directly using `node bin/rune.js`. On Windows PowerShell, use `npm.cmd` in place of `npm` if script execution is disabled.

### Configure environment variables for local development

Copy the supplied [.env.example](.env.example) template to `.env` and fill in the credentials for the provider or authentication method you want to use.

**Windows PowerShell**

```powershell
Copy-Item .env.example .env
# Edit .env, then:
node bin/rune.js
```

**macOS, Linux, or WSL**

```sh
cp .env.example .env
# Edit .env, then:
node bin/rune.js
```

Rune automatically loads the `.env` file in its own installation directory on Node.js 20.12 and later. Existing shell environment variables take precedence. Use `RUNE_ENV_FILE` to select a different file, or `node --env-file=.env bin/rune.js` on Node.js 20.6–20.11. For global installations, set environment variables in your shell or use `rune login` to store credentials locally.

| Environment variable        | Purpose                                                      |
| --------------------------- | ------------------------------------------------------------ |
| `ANTHROPIC_API_KEY`         | API key for Claude models                                    |
| `GEMINI_API_KEY`            | API key for Gemini models                                    |
| `RUNE_GOOGLE_CLIENT_ID`     | Google Desktop OAuth client ID                               |
| `RUNE_GOOGLE_CLIENT_SECRET` | Google Desktop OAuth client secret                           |
| `RUNE_GOOGLE_CLOUD_PROJECT` | Google Cloud quota project for Gemini OAuth model access     |
| `RUNE_GITHUB_CLIENT_ID`     | GitHub OAuth app client ID with device flow enabled          |
| `RUNE_GITHUB_CLIENT_SECRET` | GitHub OAuth client secret for token refresh when required   |
| `RUNE_HOME`                 | Optional override for the local rune data directory          |
| `RUNE_ENV_FILE`             | Optional path to a different environment file (set in shell) |

Only credentials relevant to your selected sign-in method are needed. `.env` and other local environment files are ignored by Git.

Open a terminal in the project you want the agent to work on and run `rune`. It offers a sign-in picker when a model credential is needed. You can also run the built entry point using `node /path/to/rune/bin/rune.js`.

### Authentication

The quickest way to obtain model access is an API key from [Anthropic Console](https://console.anthropic.com/) or [Google AI Studio](https://aistudio.google.com/apikey). The following commands validate and save keys; pasted keys are masked.

```sh
rune login --provider anthropic
rune login --provider gemini
rune whoami
rune logout gemini
rune logout
```

You can instead set `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` in your environment. Environment variables take precedence and remain active until you unset them.

#### Google browser sign-in

Create a Desktop OAuth client in the [Google Auth platform](https://console.cloud.google.com/auth/clients). Set `RUNE_GOOGLE_CLIENT_ID` and `RUNE_GOOGLE_CLIENT_SECRET` from the application's credentials. Configure the OAuth consent screen and permitted test users. The CLI uses PKCE, a random loopback port on `127.0.0.1`, and a verified one-time state value.

```sh
rune login --provider google
```

When running from source, `node bin/rune.js login --provider google` loads the local `.env` automatically on supported Node.js versions. You can also select `1` at the sign-in screen to open Google authorization in your browser.

For Gemini access through Google OAuth, set `RUNE_GOOGLE_CLOUD_PROJECT` to a Google Cloud project with the Generative Language API enabled and permission to use its quota. The login requests the additional API scopes and sends the OAuth access token with the quota project when generating content. Without the project, Google authorization establishes account identity. [Google OAuth desktop flow](https://developers.google.com/identity/protocols/oauth2/native-app) · [Gemini OAuth configuration](https://ai.google.dev/gemini-api/docs/oauth)

#### GitHub device sign-in

Register a GitHub OAuth app, enable device flow, and set `RUNE_GITHUB_CLIENT_ID` to its client ID. If your app issues refresh tokens, configure its `RUNE_GITHUB_CLIENT_SECRET` when needed for refreshing. Run:

```sh
rune login --device
```

Follow the verification URL and enter the displayed code. GitHub supplies account identity; configure an Anthropic or Gemini model credential separately. [GitHub device flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow)

The local credential store is `~/.rune/auth.json` (mode `600` on POSIX; Windows uses the user's directory permissions). Expiring OAuth credentials are refreshed when needed. Keys and tokens are redacted from transcripts, tool results, streamed text, and debug output.

## Use the agent

```sh
rune
rune --model gemini:gemini-helium
rune -p "Explain the project structure"
rune -p "Find the cause of the failing tests"
rune --resume
rune --resume <session-id> -p "Continue the task"
```

The Ink prompt supports history, multiline input (Ctrl+J), Markdown, syntax-highlighted code, and a status bar. Ctrl+C aborts the current operation. File edits show unified diffs. Approval options are `y` once, `s` for this session, `a` to save a global rule, and `N` to deny. A headless task uses configured permissions and denies actions requiring interaction. `--yolo` explicitly approves prompts, subject to deny rules.

| Command              | Purpose                                                                 |
| -------------------- | ----------------------------------------------------------------------- |
| `/help`              | Show commands                                                           |
| `/clear`             | Clear conversation and todo list                                        |
| `/compact`           | Summarize accumulated context                                           |
| `/model provider:id` | Switch model during a session                                           |
| `/cost`              | Display token usage and estimated USD cost                              |
| `/login [provider]`  | Sign in                                                                 |
| `/logout [provider]` | Remove stored credentials                                               |
| `/whoami`            | Show authentication status                                              |
| `/resume [id]`       | Select or restore a project session                                     |
| `/init`              | Generate a `RUNE.md` project instruction file using approved file tools |
| `/exit`              | Exit                                                                    |

Sessions are incrementally checkpointed as JSONL in `~/.rune/sessions/`. Resume returns to the corresponding project and restores conversation, usage, and todos. The agent warns about context pressure and automatically compacts history at the configured threshold. Input context estimates are approximate; provider-reported usage populates session totals.

## Technology stack

| Layer                | Technology                                                          |
| -------------------- | ------------------------------------------------------------------- |
| Language and runtime | TypeScript, Node.js 20+, ECMAScript modules                         |
| CLI                  | Commander                                                           |
| Terminal UI          | Ink, React, cli-highlight                                           |
| Model providers      | `@anthropic-ai/sdk`, `@google/genai`, Gemini OAuth REST streaming   |
| Tool schemas         | Zod, JSON Schema, AJV for MCP argument validation                   |
| Project tools        | Node.js filesystem and child processes, ripgrep, diff               |
| Authentication       | OAuth 2.0, PKCE, device authorization, Node.js HTTP and crypto APIs |
| Extensibility        | Model Context Protocol TypeScript SDK                               |
| Storage              | Local JSON configuration, credential files, and JSONL sessions      |
| Build                | tsup (esbuild), tsx for development                                 |
| Testing and quality  | Vitest, TypeScript, ESLint, Prettier                                |
| CI and distribution  | GitHub Actions, npm                                                 |

## Architecture

```mermaid
flowchart TD
    User[Developer] --> CLI[Commander CLI]
    CLI --> UI[Ink UI or headless terminal]
    UI --> Agent[Agent loop]
    Agent --> Providers[Provider registry]
    Providers --> Claude[Anthropic Claude]
    Providers --> Gemini[Google Gemini]
    Auth[Authentication and token store] --> Providers
    Agent --> Tools[Tool registry]
    Tools --> Permissions[Permission policy and approval]
    Permissions --> Files[File and search tools]
    Permissions --> Shell[Shell commands]
    Permissions --> MCP[MCP and web tools]
    Tools --> Task[Delegated agent]
    Agent --> Context[Context management]
    Agent --> Sessions[JSONL session store]
    Config[Global and project settings] --> Agent
    Config --> Permissions
    Agent -. typed events .-> UI
```

The agent sends the conversation and normalized tool schemas to the selected provider. When the model requests a tool, the agent validates arguments, prepares the action, applies permission rules, and executes approved tools. Results are bounded and returned to the model for the next iteration. Typed events keep model streaming and tool execution independent of the interactive UI. Session checkpoints, context summaries, and token accounting preserve progress across long tasks.

### Repository structure

```text
rune/
├── bin/rune.js           # npm executable entry point
├── src/
│   ├── index.ts           # CLI commands and session orchestration
│   ├── agent/             # Agent loop, context, events and sub-agents
│   ├── auth/              # OAuth, API keys, token storage and refresh
│   ├── config/            # Models, settings and storage paths
│   ├── providers/         # Claude and Gemini adapters
│   ├── tools/             # Files, search, shell, todos and web fetch
│   ├── permissions/       # Approval policy and project path validation
│   ├── mcp/               # MCP transports and tool discovery
│   ├── session/           # Persistent conversation checkpoints
│   ├── ui/                # Ink interface and headless rendering
│   └── utils/             # Redaction, private files and debug logging
├── tests/                 # Unit and integration tests
├── scripts/               # Offline demo and benchmark
├── docs/                  # Demo recording
├── .github/workflows/     # CI and release workflows
├── .env.example           # Environment configuration template
├── PRD.md                 # Product requirements
└── package.json           # Dependencies and npm scripts
```

## Configuration

Global settings are stored in `~/.rune/settings.json`; project settings are `.rune/settings.json`. Project scalar settings override global ones. Permission rules are combined, with deny rules winning. `RUNE.md` in the working directory is injected into the system prompt. Set `RUNE_HOME` to isolate global settings, credentials, sessions, and debug files in a different local directory.

If you used an earlier mycli build, rune can reuse your existing data. The legacy `~/.mycli` directory is used when `~/.rune` does not exist. Existing `.mycli/settings.json`, `MYCLI.md`, and `MYCLI_` environment variables are accepted as fallbacks. New projects use the `rune` names shown here.

```json
{
  "model": "anthropic:claude-sonnet-4-6",
  "maxIterations": 25,
  "maxOutputTokens": 4096,
  "compactThreshold": 0.8,
  "models": {
    "gemini:gemini-helium": {
      "contextLimit": 1000000,
      "input": 1.5,
      "output": 7.5
    }
  },
  "permissions": {
    "allow": ["bash(npm test)"],
    "ask": [],
    "deny": ["bash(git push)"]
  }
}
```

The `models` catalog defines model context limits and standard USD prices per million tokens, which can change. Estimates assume the configured rates and count cache tokens at standard input rates. Models without a configured rate report usage with unknown cost. See [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing) and [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing).

Permission selectors match a tool or its exact scope, such as `edit_file(src/index.ts)` or `bash(npm test)`. Read and search tools are allowed by default. File tools resolve paths within the project, including symlink targets, and require a fresh read before modifying existing files. File writes are atomic and check for concurrent changes. Shell commands execute as the current OS user from the project directory; they require explicit approval or an applicable rule. The native Windows command shell is used on Windows, and `/bin/sh` on POSIX.

### MCP and additional tools

Tools include `read_file`, `list_dir`, `glob`, `grep`, `edit_file`, `write_file`, `bash`, `todo_write`, `web_fetch`, and `task`. The task tool starts an isolated agent conversation within the same project and shares permission rules. It returns a summary and adds its model usage to the session.

Add MCP servers to settings. Stdio and Streamable HTTP transports are supported.

```json
{
  "mcpServers": {
    "local": {
      "transport": "stdio",
      "command": "node",
      "args": ["path/to/server.js"],
      "env": {}
    },
    "remote": {
      "transport": "http",
      "url": "http://127.0.0.1:3000/mcp",
      "headers": {}
    }
  }
}
```

Server connections are permission-gated. Discovered tools use names such as `mcp_local_echo` and default to asking before invocation. A saved connection approval is scoped to the exact server configuration. Avoid storing sensitive MCP headers in a checked-in settings file. `web_fetch` accepts HTTP(S), reads bounded text responses, and reports redirects for separate approval.

Enable `--debug` for redacted event metadata in `~/.rune/debug.log`. No telemetry is sent by rune. Provider calls and explicitly authorized MCP and web requests use their respective services.

## Development and release

Use the TypeScript entry point for development without a separate build step:

```sh
npm run dev
npm run dev -- -p "Explain this codebase"
node --env-file=.env --import tsx src/index.ts
```

Run the project checks and packaging commands:

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run demo
npm run benchmark -- --dry-run
npm pack --dry-run
npm pack
```

Tests use temporary projects, mocked model and authentication responses, and a local MCP fixture. They do not require a paid model API call. The recorded [offline demo](docs/demo.cast) demonstrates a seeded failing test, an approved diff, and a passing verification command using a mocked provider. Play it with `asciinema play docs/demo.cast`.

Run `npm run benchmark -- --model anthropic:claude-sonnet-4-6` with a provider API key to evaluate ten seeded bug-fix tasks against the PRD's 7/10 target. The dry run checks the fixtures with reference solutions and makes no model requests.

CI runs on Linux and Windows with Node 20 and 22. The manually dispatched release workflow validates and publishes through npm trusted publishing. Before publishing, confirm package-name ownership, choose the final licensing terms, and configure the repository as a trusted publisher in npm. Local package creation and installation are available now.

## Project status

The core agent, providers, authentication flows, terminal interface, sessions, MCP tools, and release packaging are implemented. Automated tests cover the agent loop, both model adapters, credentials, OAuth flows, project tools, sessions, MCP transports, and end-to-end CLI execution against a local model fixture. Live provider authentication and the public npm release require account credentials and application configuration.

See [PRD.md](PRD.md) for the complete product requirements and milestones.
