# mycli

A permissioned terminal coding agent with streaming Claude and Gemini providers, an Ink interface, resumable sessions, project tools, and MCP support. See [PRD.md](PRD.md) for the product requirements.

## Install and run

Requirements are Node.js 20+, npm, and ripgrep (`rg` on your PATH). From this repository:

```sh
npm ci
npm run build
npm link
```

Alternatively, install the local package globally without linking: `npm install -g .`. The working npm package name is `mycli`; public distribution depends on registering the final package name and configuring the release workflow.

Open a terminal in the project you want the agent to work on and run `mycli`. It offers a sign-in picker when a model credential is needed. You can also run the built entry point using `node /path/to/mycli/bin/mycli.js`.

### Authentication

The quickest way to obtain model access is an API key from [Anthropic Console](https://console.anthropic.com/) or [Google AI Studio](https://aistudio.google.com/apikey). The following commands validate and save keys; pasted keys are masked.

```sh
mycli login --provider anthropic
mycli login --provider gemini
mycli whoami
mycli logout gemini
mycli logout
```

You can instead set `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` in your environment. Environment variables take precedence and remain active until you unset them.

#### Google browser sign-in

Create a Desktop OAuth client in the [Google Auth platform](https://console.cloud.google.com/auth/clients). Set `MYCLI_GOOGLE_CLIENT_ID` and `MYCLI_GOOGLE_CLIENT_SECRET` from the application's credentials. Configure the OAuth consent screen and permitted test users. The CLI uses PKCE, a random loopback port on `127.0.0.1`, and a verified one-time state value.

```sh
mycli login --provider google
```

For Gemini access through Google OAuth, set `MYCLI_GOOGLE_CLOUD_PROJECT` to a Google Cloud project with the Generative Language API enabled and permission to use its quota. The login requests the additional API scopes and sends the OAuth access token with the quota project when generating content. Without the project, Google authorization establishes account identity. [Google OAuth desktop flow](https://developers.google.com/identity/protocols/oauth2/native-app) · [Gemini OAuth configuration](https://ai.google.dev/gemini-api/docs/oauth)

#### GitHub device sign-in

Register a GitHub OAuth app, enable device flow, and set `MYCLI_GITHUB_CLIENT_ID` to its client ID. If your app issues refresh tokens, configure its `MYCLI_GITHUB_CLIENT_SECRET` when needed for refreshing. Run:

```sh
mycli login --device
```

Follow the verification URL and enter the displayed code. GitHub supplies account identity; configure an Anthropic or Gemini model credential separately. [GitHub device flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow)

The local credential store is `~/.mycli/auth.json` (mode `600` on POSIX; Windows uses the user's directory permissions). Expiring OAuth credentials are refreshed when needed. Keys and tokens are redacted from transcripts, tool results, streamed text, and debug output.

## Use the agent

```sh
mycli
mycli --model gemini:gemini-helium
mycli -p "Explain the project structure"
mycli --resume
mycli --resume <session-id> -p "Continue the task"
```

The Ink prompt supports history, multiline input (Ctrl+J), Markdown, syntax-highlighted code, and a status bar. Ctrl+C aborts the current operation. File edits show unified diffs. Approval options are `y` once, `s` for this session, `a` to save a global rule, and `N` to deny. A headless task uses configured permissions and denies actions requiring interaction. `--yolo` explicitly approves prompts, subject to deny rules.

| Command              | Purpose                                                                  |
| -------------------- | ------------------------------------------------------------------------ |
| `/help`              | Show commands                                                            |
| `/clear`             | Clear conversation and todo list                                         |
| `/compact`           | Summarize accumulated context                                            |
| `/model provider:id` | Switch model during a session                                            |
| `/cost`              | Display token usage and estimated USD cost                               |
| `/login [provider]`  | Sign in                                                                  |
| `/logout [provider]` | Remove stored credentials                                                |
| `/whoami`            | Show authentication status                                               |
| `/resume [id]`       | Select or restore a project session                                      |
| `/init`              | Generate a `MYCLI.md` project instruction file using approved file tools |
| `/exit`              | Exit                                                                     |

Sessions are incrementally checkpointed as JSONL in `~/.mycli/sessions/`. Resume returns to the corresponding project and restores conversation, usage, and todos. The agent warns about context pressure and automatically compacts history at the configured threshold. Input context estimates are approximate; provider-reported usage populates session totals.

## Configuration

Global settings are stored in `~/.mycli/settings.json`; project settings are `.mycli/settings.json`. Project scalar settings override global ones. Permission rules are combined, with deny rules winning. `MYCLI.md` in the working directory is injected into the system prompt. Set `MYCLI_HOME` to isolate global settings, credentials, sessions, and debug files in a different local directory.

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

Enable `--debug` for redacted event metadata in `~/.mycli/debug.log`. No telemetry is sent by mycli. Provider calls and explicitly authorized MCP and web requests use their respective services.

## Development and release

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run demo
npm run benchmark -- --dry-run
npm pack --dry-run
```

Tests use temporary projects, mocked model and authentication responses, and a local MCP fixture. They do not require a paid model API call. The recorded [offline demo](docs/demo.cast) demonstrates a seeded failing test, an approved diff, and a passing verification command using a mocked provider. Play it with `asciinema play docs/demo.cast`.

Run `npm run benchmark -- --model anthropic:claude-sonnet-4-6` with a provider API key to evaluate ten seeded bug-fix tasks against the PRD's 7/10 target. The dry run checks the fixtures with reference solutions and makes no model requests.

CI runs on Linux and Windows with Node 20 and 22. The manually dispatched release workflow validates and publishes through npm trusted publishing. Before publishing, confirm package-name ownership, choose the final licensing terms, and configure the repository as a trusted publisher in npm. Local package creation and installation are available now.
