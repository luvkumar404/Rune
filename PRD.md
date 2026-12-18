# PRD: mycli, a Terminal Coding Agent

**Status:** Draft v1
**Working name:** `mycli` (rename freely)
**Language / runtime:** TypeScript on Node.js
**Distribution:** npm package (`npm i -g mycli`)

---

## 1. Overview

`mycli` is a command-line coding agent. A developer runs it inside a project directory, describes a task in plain English, and the agent reads files, searches the codebase, edits code, and runs shell commands to complete it, asking for permission before anything risky.

It is built from scratch around one core idea: **an LLM in a loop that can call tools**. Authentication works from the terminal in the style of Codex: on first run the user chooses how to sign in (browser login, device code, or API key), and credentials are stored locally.

### Problem

Developers want an agentic coding assistant that lives in the terminal, works with the model provider they already use, and does not require a separate web app or IDE.

### Solution

A single installable CLI that:

- signs the user in from the terminal,
- talks to Anthropic and Gemini models behind one provider interface,
- exposes a safe, permissioned toolset (files, search, shell),
- keeps long sessions usable through context management.

---

## 2. Goals and Non-Goals

### Goals

1. A working agent loop with streaming output and tool use.
2. Codex-style CLI authentication (browser OAuth with PKCE, device code, API key).
3. Support for Anthropic and Gemini models, switchable at runtime.
4. A permission system so the agent never writes files or runs commands without consent (unless the user allows it).
5. Sessions that can be resumed, and context management that keeps long tasks working.
6. A clean, fast terminal UI with diffs and status information.

### Non-Goals (v1)

- A web dashboard or hosted SaaS.
- IDE extensions.
- Multi-user team features, billing, or usage metering.
- Running agents in the cloud or on remote machines.
- Supporting providers beyond Anthropic and Gemini.

---

## 3. Target Users

| User | Need |
|---|---|
| Solo developer | Delegate small refactors, bug fixes, and test writing from the terminal |
| Student / learner | Understand an unfamiliar codebase by asking questions |
| Power user | Script the agent headlessly (`mycli -p "..."`) in CI or shell pipelines |

---

## 4. User Stories

1. As a developer, I run `mycli` and, if not signed in, I am offered clear sign-in choices.
2. As a developer, I sign in with my browser and return to the terminal already authenticated.
3. As a developer on an SSH machine, I sign in with a device code without needing a local browser.
4. As a developer, I can use my own API key instead of any account login.
5. As a developer, I ask "fix the failing tests" and watch the agent read files, edit code, and run the tests.
6. As a developer, I see a diff before any file edit is applied and can approve or reject it.
7. As a developer, I can switch models mid-session with `/model`.
8. As a developer, I can resume yesterday's session.
9. As a developer, I can add project instructions in a file at the repo root that the agent always follows.
10. As a developer, I can cancel a running turn with Ctrl+C without corrupting my files or session.

---

## 5. Functional Requirements

### 5.1 Authentication

**First-run picker**

```
How would you like to sign in?
  ❯ Sign in with Google
    Sign in with GitHub
    Use an API key (Anthropic or Gemini)
```

| ID | Requirement |
|---|---|
| A1 | Browser login uses OAuth 2.0 authorization code flow with PKCE and a loopback redirect (`http://127.0.0.1:<random-port>/callback`). |
| A2 | The CLI verifies the `state` parameter and shuts down the local callback server after one request. |
| A3 | Device-code login (`mycli login --device`) prints a user code and URL and polls until approved. |
| A4 | API-key login accepts a pasted key or `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` environment variables and validates the key with a minimal request. |
| A5 | Credentials are stored in `~/.mycli/auth.json` with file mode `600`, or in the OS keychain where available. |
| A6 | Access tokens are refreshed automatically before expiry. |
| A7 | Commands: `mycli login`, `mycli logout`, `mycli whoami`, and slash commands `/login`, `/logout`. |
| A8 | Tokens and keys are never written to logs, transcripts, or error messages. |

**Identity provider options (decision pending, see Open Questions)**

- Option 1: Clerk as OAuth provider (hosted sign-in with Google and GitHub, no frontend to build).
- Option 2: Direct Google OAuth (installed-app flow with PKCE) and GitHub device flow.

### 5.2 Model Providers

| ID | Requirement |
|---|---|
| M1 | A `Provider` interface hides SDK differences. The agent loop never sees provider-specific message shapes. |
| M2 | Adapters for Anthropic (`@anthropic-ai/sdk`) and Gemini (`@google/genai`). |
| M3 | Streaming text to the UI as tokens arrive. |
| M4 | Normalized tool-call format. Generate tool-call IDs locally when a provider does not supply them. |
| M5 | Tool schemas are written once (zod) and converted per provider. Gemini's supported JSON Schema subset is respected. |
| M6 | `/model <provider>:<model-id>` switches models. Model IDs live in config, not hardcoded. |
| M7 | Token usage and estimated cost are tracked per session and shown in the status bar and `/cost`. |

### 5.3 Agent Loop

1. Send system prompt, tool definitions, and message history to the model.
2. Stream the response. Collect text and tool calls.
3. For each tool call: check permissions, execute, capture the result (truncated if large).
4. Append tool results and call the model again.
5. Stop when the model returns no tool calls, the user cancels, or a safety limit is hit.

| ID | Requirement |
|---|---|
| L1 | Tool errors are returned to the model as results, never thrown as crashes. |
| L2 | A per-turn iteration cap prevents infinite loops (configurable). |
| L3 | Cancellation (Ctrl+C) aborts the in-flight request and any running command, and leaves the session in a valid state. |
| L4 | The loop emits typed events (text delta, tool start, tool result, permission request, done). The UI only renders events, so the agent can also run headless. |
| L5 | Headless mode: `mycli -p "<prompt>"` runs one task and prints the result. |

### 5.4 Tools

| Tool | Behavior | Default permission |
|---|---|---|
| `read_file` | Read a file with line numbers, optional offset and limit | Allow |
| `glob` | Find files by pattern | Allow |
| `grep` | Search file contents (wraps ripgrep) | Allow |
| `list_dir` | List a directory | Allow |
| `edit_file` | Replace an exact string; fail if not found or not unique | Ask |
| `write_file` | Create or overwrite a file | Ask |
| `bash` | Run a shell command with timeout and output cap | Ask |
| `todo_write` | Maintain a task list for the session | Allow |
| `web_fetch` | Fetch a URL as text | Ask |
| `task` (sub-agent) | Run an isolated agent loop and return a summary | Allow |

Rules:

- `edit_file` and `write_file` require that the file was read earlier in the session (for existing files).
- Large outputs are truncated with a clear marker.
- All paths are resolved and must stay inside the project directory unless explicitly allowed.

### 5.5 Permissions

| ID | Requirement |
|---|---|
| P1 | Three outcomes per action: allow, ask, deny. |
| P2 | Edits show a diff in the approval dialog. |
| P3 | The user can approve once, approve for the session, or save an "always allow" rule (for example `bash(npm test)`). |
| P4 | Deny rules always win over allow rules. |
| P5 | Rules load from global config (`~/.mycli/settings.json`) and project config (`.mycli/settings.json`). |
| P6 | A `--yolo`-style flag may skip prompts but requires an explicit opt-in and prints a warning. |

### 5.6 Terminal UI

- Built with Ink (React for terminals).
- Components: prompt with history and multiline input, message list, tool-call blocks, diff view, permission dialog, spinner, status bar (model, tokens, cost, auth state).
- Markdown rendering for model output, with syntax-highlighted code blocks.

### 5.7 Slash Commands

`/help`, `/clear`, `/compact`, `/model`, `/cost`, `/login`, `/logout`, `/resume`, `/init` (generate a project instructions file).

### 5.8 Context Management and Sessions

| ID | Requirement |
|---|---|
| C1 | Count tokens per turn and warn near the model's context limit. |
| C2 | Truncate oversized tool results before they enter history. |
| C3 | `/compact` and automatic compaction summarize older turns when a threshold is crossed. |
| C4 | System prompt and tool definitions are cache-friendly (stable ordering) for providers that support prompt caching. |
| C5 | Sessions are stored as JSONL under `~/.mycli/sessions/`. `mycli --resume` lists and restores them. |
| C6 | A project instructions file (for example `MYCLI.md`) at the repo root is injected into the system prompt. |

### 5.9 MCP Support (Phase 3)

- Connect to MCP servers listed in config (stdio and HTTP transports).
- Adapt MCP tools into the internal `ToolDef` format.
- MCP tools default to "ask" permission.

---

## 6. Non-Functional Requirements

| Area | Requirement |
|---|---|
| Startup time | Under 500 ms to the prompt on a typical laptop (bundle with `tsup` or `esbuild`) |
| Security | Loopback server bound to `127.0.0.1`, PKCE, `state` check, `600` credential file, no secrets in logs |
| Safety | Path sandboxing, command timeouts, output caps, cancellation |
| Reliability | Session transcripts are written incrementally so a crash loses at most the current turn |
| Portability | macOS, Linux, Windows (WSL first; native Windows best-effort) |
| Observability | Local debug log (`--debug`) with redaction; no telemetry in v1 |
| Testing | Unit tests for tools, permissions, PKCE, provider adapters; integration tests with a mocked provider |

---

## 7. Architecture

```
┌─────────────────────────── mycli ───────────────────────────┐
│                                                              │
│  UI (Ink)  ◄── events ──  Agent Loop  ──►  Provider Registry │
│     │                        │                 │             │
│     │ permission prompts     │ tool calls      ├─ Anthropic  │
│     ▼                        ▼                 └─ Gemini     │
│  Permissions  ◄──────────  Tools (fs, grep, bash, web, MCP)  │
│                                                              │
│  Auth (login flows, token store, refresh)                    │
│  Session store (JSONL)   Config loader (global + project)    │
└──────────────────────────────────────────────────────────────┘
```

### Repository Layout

```
mycli/
├── bin/mycli.js
├── src/
│   ├── index.ts
│   ├── commands/        # chat, login, logout, whoami, resume
│   ├── auth/
│   │   ├── flows/       # oauth-loopback, device-code, api-key
│   │   ├── providers/   # google, github, clerk (optional)
│   │   ├── pkce.ts
│   │   ├── token-store.ts
│   │   ├── refresh.ts
│   │   └── open-browser.ts
│   ├── agent/           # loop, system-prompt, context, compact, subagent, events
│   ├── providers/       # types, anthropic, gemini, schema, registry
│   ├── tools/           # read-file, write-file, edit-file, glob, grep, bash, todo, web-fetch
│   ├── permissions/     # policy, rules, sandbox, prompt
│   ├── ui/              # App, Prompt, Message, ToolCall, DiffView, PermissionDialog, StatusBar
│   ├── slash/
│   ├── mcp/
│   ├── session/
│   ├── config/
│   └── utils/
├── tests/
├── tsup.config.ts
└── package.json
```

### Technology Choices

| Concern | Choice |
|---|---|
| Language | TypeScript, Node.js 20+ |
| CLI parsing | `commander` |
| Terminal UI | Ink + React |
| Schemas | `zod` |
| Search | `ripgrep` (shelled out) |
| Build | `tsup` |
| Tests | Vitest |
| Credential storage | `keytar` with file fallback |
| Lint / format | ESLint, Prettier |

---

## 8. Data and Storage

| Path | Contents |
|---|---|
| `~/.mycli/auth.json` | Per-provider credentials (OAuth tokens or API keys), mode `600` |
| `~/.mycli/settings.json` | Global settings: default model, permission rules, MCP servers |
| `~/.mycli/sessions/*.jsonl` | Conversation transcripts |
| `<repo>/.mycli/settings.json` | Project-level permission rules and config |
| `<repo>/MYCLI.md` | Project instructions injected into the system prompt |

---

## 9. Milestones

### Phase 0: Foundations (Days 1-2)
- Repo setup, build, lint, test scaffolding
- Provider interface and Anthropic adapter with streaming
- Basic REPL

**Done when:** a typed prompt streams a model reply in the terminal.

### Phase 1: Agent Core (Week 1)
- Agent loop with tool calling
- Tools: `read_file`, `glob`, `grep`, `bash`, `edit_file`, `write_file`
- Permission policy with ask/allow/deny and diff approval
- System prompt with environment context
- Cancellation

**Done when:** the agent can fix a seeded failing test in a sample repo, asking permission for each edit and command.

### Phase 2: Authentication (Week 2)
- First-run picker
- API-key flow with validation
- OAuth loopback flow with PKCE
- Device-code flow
- Token store, refresh, `login` / `logout` / `whoami`
- Gemini adapter and `/model` switching

**Done when:** a fresh machine can sign in with each method and run a task on both providers.

### Phase 3: Usability (Week 3)
- Ink UI polish: diff view, status bar, markdown rendering
- Sessions and `--resume`
- Context truncation, compaction, `/compact`, `/cost`
- Project instructions file and `/init`
- Headless mode (`-p`)

**Done when:** a long multi-file task completes without exceeding context limits, and the session can be resumed.

### Phase 4: Extensibility (Week 4)
- Sub-agents (`task` tool)
- MCP client and tool adapter
- `web_fetch`
- Todo tool

**Done when:** an MCP server's tools appear in the agent's toolset and are permission-gated.

### Phase 5: Release (Week 5)
- Bundling, npm publish, install docs
- CI (lint, typecheck, test), release workflow
- Security review of auth and shell tool
- README with demo recording

---

## 10. Success Metrics

| Metric | Target |
|---|---|
| Task success on a set of 10 seeded bug-fix tasks | At least 7 of 10 completed with correct tests passing |
| Time from install to first completed task | Under 5 minutes |
| Cold start to prompt | Under 500 ms |
| Unapproved file writes or shell commands | Zero |
| Credentials found in logs or transcripts | Zero |

---

## 11. Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Provider tool-calling formats differ and cause subtle bugs | Single normalized message type, adapter tests with recorded fixtures |
| Agent damages files or runs destructive commands | Read-before-write, exact-match edits, path sandbox, default ask for writes and shell, diff previews |
| Context overflow on large repos | Output truncation, ripgrep-based search instead of reading whole files, compaction, sub-agents |
| OAuth misconfiguration exposes tokens | PKCE, loopback binding, `state` check, `600` file mode, redaction in logs |
| Login may not grant model access for some providers | Keep API-key login as the guaranteed path; treat account login as additive |
| Cross-platform shell differences | Target macOS/Linux/WSL first; isolate shell handling in one module |
| Cost surprises from long loops | Iteration cap, per-session cost display, warnings |

---

## 12. Open Questions

1. **Identity provider:** use Clerk as the OAuth provider, or Google and GitHub directly? Clerk keeps user management but adds a hosted dependency for a pure CLI.
2. **What does account login unlock?** Confirm from current Gemini API documentation which OAuth scopes and endpoints can authorize model calls directly. Anthropic access is assumed to be API-key based.
3. **Hosted proxy:** should a later version add a backend that holds provider keys and meters usage per signed-in user?
4. **Windows:** native support in v1, or WSL only?
5. **Naming and distribution:** final package name, license, and whether to open-source from day one.

---

## 13. Out of Scope for v1 (Future Ideas)

- Hosted account with usage dashboard and billing
- IDE integrations (VS Code, JetBrains)
- Git-aware workflows (auto-commit, PR creation)
- Hooks (shell commands triggered by agent events)
- Plugin system and custom slash commands
- Background and parallel agents
- Additional providers (OpenAI, local models)