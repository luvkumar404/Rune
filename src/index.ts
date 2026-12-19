import { Command } from "commander";
import { Agent, type AgentOptions } from "./agent/loop.js";
import { systemPrompt } from "./agent/system-prompt.js";
import { taskTool } from "./agent/subagent.js";
import { compactHistory } from "./agent/context.js";
import { AuthManager } from "./auth/manager.js";
import type { AuthProvider } from "./auth/token-store.js";
import { defaultModels } from "./config/models.js";
import { loadSettings, saveAllowRule } from "./config/settings.js";
import { loadRuneEnvironment } from "./config/environment.js";
import { Policy, type Action, type Approval } from "./permissions/policy.js";
import { Sandbox } from "./permissions/sandbox.js";
import { createProvider, parseModel } from "./providers/registry.js";
import { tools } from "./tools/index.js";
import { Terminal, safeText } from "./ui/terminal.js";
import type { InkTerminal } from "./ui/ink-terminal.js";
import { SessionStore, type SessionSnapshot } from "./session/store.js";
import { DebugLog } from "./utils/debug.js";
import { errorMessage } from "./utils/output.js";
import type { AgentEvent } from "./agent/events.js";
import type { McpConnections } from "./mcp/client.js";

interface CliOptions {
  prompt?: string;
  model?: string;
  yolo?: boolean;
  resume?: string | boolean;
  debug?: boolean;
}
const slashHelp = `Commands\n/help — show commands\n/clear — clear conversation\n/compact — summarize context\n/model [provider:id] — show or switch model\n/cost — session usage and estimated cost\n/login [provider] — sign in\n/logout [provider] — remove saved credentials\n/whoami — authentication status\n/resume [id] — restore a session\n/init — generate project instructions\n/exit — exit rune`;

function authProvider(value?: string): AuthProvider | undefined {
  if (!value) return undefined;
  if (
    value === "anthropic" ||
    value === "gemini" ||
    value === "google" ||
    value === "github"
  )
    return value;
  throw new Error("Choose anthropic, gemini, google, or github");
}

async function loginCommand(options: { device?: boolean; provider?: string }) {
  const auth = new AuthManager();
  await auth.load();
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.on("SIGINT", interrupt);
  let ui: InkTerminal | undefined;
  try {
    if (process.stdin.isTTY && process.stdout.isTTY) {
      const { InkTerminal } = await import("./ui/ink-terminal.js");
      ui = new InkTerminal();
      ui.interrupt = interrupt;
      ui.setBusy(true);
    }
    const method = options.device ? "github" : authProvider(options.provider);
    if (options.device && options.provider && options.provider !== "github")
      throw new Error("Device-code login uses GitHub");
    await auth.login(
      {
        ask: (prompt, secret, choices) =>
          ui
            ? ui.ask(prompt, secret, controller.signal, false, false, choices)
            : Promise.reject(
                new Error(
                  "Interactive login requires a terminal or an API key environment variable.",
                ),
              ),
        notify: (text) =>
          ui ? ui.notify(text) : process.stdout.write(`${safeText(text)}\n`),
      },
      controller.signal,
      method,
    );
  } finally {
    ui?.close();
    process.removeListener("SIGINT", interrupt);
  }
}

async function chat(options: CliOptions): Promise<void> {
  const headless = options.prompt !== undefined;
  const terminal = new Terminal();
  const sandbox = await Sandbox.create(process.cwd());
  const settings = await loadSettings(sandbox.root, options.model);
  const auth = new AuthManager();
  await auth.load();
  const sessions = new SessionStore();
  const debug = new DebugLog(Boolean(options.debug));
  let ui: InkTerminal | undefined;
  let mcp: McpConnections | undefined;
  let agent: Agent | undefined;
  let sessionId: string = sessions.createId();
  let model = settings.model;
  let closed = false;
  let active: AbortController | undefined;
  const idle = new AbortController();
  const interrupt = () => {
    if (active) {
      active.abort();
      if (!agent) closed = true;
    } else {
      closed = true;
      idle.abort();
      ui?.cancel();
    }
  };
  process.on("SIGINT", interrupt);
  const notify = (text: string) => {
    if (ui) ui.notify(text);
    else process.stderr.write(`${safeText(text)}\n`);
  };
  const status = () => {
    if (!ui) return;
    ui.status({
      model,
      auth: auth.hasModel(parseModel(model).provider)
        ? "signed in"
        : "sign in required",
      tokens: agent
        ? `${agent.usage.inputTokens + agent.usage.outputTokens} tokens`
        : "",
      cost: agent
        ? `~$${agent.estimatedCost.toFixed(4)}${agent.unpricedUsage ? "+" : ""}`
        : "",
      todos: agent ? [...agent.todos] : [],
    });
  };
  const emit = (event: AgentEvent) => {
    debug.event(event);
    if (ui) ui.emit(event);
    else terminal.emit(event);
    if (event.type === "usage" || event.type === "todo") status();
  };
  const approve = (action: Action, signal: AbortSignal): Promise<Approval> =>
    ui ? ui.approve(action, signal) : Promise.resolve("deny");
  const policy = new Policy(settings.permissions, options.yolo, (rule) =>
    saveAllowRule(settings.globalPath, rule),
  );
  const withActive = async <T>(
    operation: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    active = new AbortController();
    ui?.setBusy(true);
    try {
      return await operation(active.signal);
    } finally {
      active = undefined;
      ui?.setBusy(false);
    }
  };
  const login = (method?: AuthProvider) =>
    withActive((signal) =>
      auth.login(
        {
          ask: (prompt, secret, choices) =>
            ui
              ? ui.ask(prompt, secret, signal, false, false, choices)
              : Promise.reject(new Error("Run rune login in a terminal.")),
          notify,
        },
        signal,
        method,
      ),
    );
  const checkpoint = async () => {
    if (!agent) return;
    await sessions.checkpoint(sessionId, sandbox.root, {
      model,
      history: agent.history,
      usage: agent.usage,
      estimatedCost: agent.estimatedCost,
      unpricedUsage: agent.unpricedUsage,
      todos: agent.todos,
    });
  };
  const listSessions = async (
    requested?: string | boolean,
  ): Promise<SessionSnapshot | undefined> => {
    if (typeof requested === "string" && requested.trim()) {
      const snapshot = await sessions.load(requested.trim());
      if (snapshot.root !== sandbox.root)
        throw new Error("Session belongs to another project directory");
      return snapshot;
    }
    const available = await sessions.list(sandbox.root);
    if (!available.length) {
      notify("No saved sessions for this project.");
      return undefined;
    }
    const choices = available
      .map(
        (session, index) =>
          `${index + 1}. ${session.id}  ${session.updatedAt.slice(0, 19).replace("T", " ")}  ${session.model}`,
      )
      .join("\n");
    if (!ui) {
      process.stdout.write(`${choices}\n`);
      return undefined;
    }
    ui.notify(choices);
    const selection = Number(
      await ui.ask(
        "Resume which session? Enter its number, or 0 to cancel.",
        false,
        idle.signal,
      ),
    );
    return available[selection - 1];
  };
  const makeProvider = (selection: string) =>
    createProvider(selection, settings.maxOutputTokens, auth, settings.models);
  const switchModel = async (selection: string, signal: AbortSignal) => {
    if (!agent) return;
    const provider = await makeProvider(selection);
    if (
      parseModel(selection).provider !== parseModel(model).provider &&
      agent.history.length
    ) {
      notify("Summarizing conversation for the new model…");
      const compacted = await compactHistory(
        provider,
        agent.history,
        signal,
        true,
      );
      agent.history.splice(0, agent.history.length, ...compacted.history);
      agent.account(compacted.usage, provider);
    }
    agent.setProvider(provider);
    model = selection;
    await checkpoint();
    status();
  };
  const restore = async (
    snapshot: SessionSnapshot,
    override?: string,
    signal = idle.signal,
  ) => {
    if (!agent) return;
    const selection = override ?? snapshot.model;
    const provider = await makeProvider(selection);
    const compacted =
      parseModel(snapshot.model).provider !== parseModel(selection).provider &&
      snapshot.history.length
        ? await compactHistory(provider, snapshot.history, signal, true)
        : undefined;
    agent.clear();
    agent.setProvider(provider);
    agent.history.push(...(compacted?.history ?? snapshot.history));
    Object.assign(agent.usage, snapshot.usage);
    agent.estimatedCost = snapshot.estimatedCost;
    agent.unpricedUsage = snapshot.unpricedUsage;
    if (compacted) agent.account(compacted.usage, provider);
    agent.todos.push(...snapshot.todos);
    sessionId = snapshot.id;
    model = selection;
    status();
    notify(`Resumed session ${sessionId}`);
    if (ui)
      for (const message of snapshot.history.slice(-10)) {
        const text = message.content
          .flatMap((block) =>
            block.type === "text" && !block.gemini?.thought ? [block.text] : [],
          )
          .join("\n");
        if (text) ui.log(text, message.role === "user" ? "user" : "text");
      }
  };
  try {
    if (!headless && process.stdin.isTTY && process.stdout.isTTY) {
      const { InkTerminal } = await import("./ui/ink-terminal.js");
      ui = new InkTerminal();
      ui.interrupt = interrupt;
    } else if (!headless && options.resume === undefined)
      throw new Error('Use -p "<prompt>" for non-interactive execution.');
    status();
    if (options.yolo)
      notify(
        "Warning: --yolo automatically approves permission prompts. Deny rules still apply.",
      );
    let saved: SessionSnapshot | undefined;
    if (options.resume !== undefined) {
      saved = await listSessions(options.resume);
      if (!saved && !ui) return;
      if (saved && !options.model) model = saved.model;
    }
    if (!ui && !headless) {
      notify("Use -p with --resume <id> to run a headless task.");
      return;
    }
    // Prefer an available provider for a fresh session with no explicit selection.
    if (
      !options.model &&
      !saved &&
      !auth.hasModel(parseModel(model).provider)
    ) {
      const alternative = (["anthropic", "gemini"] as const).find((provider) =>
        auth.hasModel(provider),
      );
      if (alternative) model = defaultModels[alternative];
    }
    while (!auth.hasModel(parseModel(model).provider)) {
      if (!ui)
        throw new Error(
          `Run rune login --provider ${parseModel(model).provider} or configure its API key.`,
        );
      notify(
        "Choose how to sign in to rune. A model credential is needed to run tasks.",
      );
      try {
        const result = await login();
        if (result && !options.model && !saved) model = defaultModels[result];
      } catch (error) {
        if (closed || idle.signal.aborted) return;
        notify(errorMessage(error));
      }
      status();
      if (closed) return;
    }
    if (Object.keys(settings.mcpServers).length) {
      const { McpConnections } = await import("./mcp/client.js");
      mcp = new McpConnections();
      await withActive((signal) =>
        mcp!.connect(
          settings.mcpServers,
          sandbox.root,
          policy,
          (action) => approve(action, signal),
          notify,
          signal,
        ),
      );
    }
    const definitions = [...tools, ...(mcp?.tools ?? [])];
    const baseOptions: Omit<AgentOptions, "provider" | "tools"> = {
      sandbox,
      policy,
      system: await systemPrompt(sandbox),
      maxIterations: settings.maxIterations,
      compactThreshold: settings.compactThreshold,
      emit,
      approve,
      checkpoint,
    };
    definitions.push(taskTool(() => agent!, baseOptions, definitions));
    agent = new Agent({
      ...baseOptions,
      provider: await makeProvider(model),
      tools: definitions,
    });
    if (saved)
      await withActive((signal) => restore(saved, options.model, signal));
    status();
    const run = async (prompt: string) =>
      withActive(async (signal) => {
        await auth.load();
        agent!.setProvider(await makeProvider(model));
        return agent!.run(prompt, signal);
      });
    if (headless) {
      const result = await run(options.prompt!);
      if (result !== "completed")
        process.exitCode = result === "cancelled" ? 130 : 1;
      return;
    }
    notify(
      `rune · ${sandbox.root}\nSession ${sessionId}\nType /help for commands.`,
    );
    while (!closed && ui) {
      let prompt: string;
      try {
        prompt = (await ui.ask("›", false, idle.signal, true)).trim();
      } catch {
        break;
      }
      if (!prompt) continue;
      try {
        if (prompt === "/exit") break;
        if (!prompt.startsWith("/")) {
          await run(prompt);
          continue;
        }
        const [command, ...args] = prompt.split(" ");
        const argument = args.join(" ").trim();
        switch (command) {
          case "/help":
            notify(slashHelp);
            break;
          case "/clear":
            agent.clear();
            await checkpoint();
            status();
            notify("Conversation cleared.");
            break;
          case "/compact":
            await withActive((signal) => agent!.compact(signal, true));
            notify("Context compacted.");
            break;
          case "/model":
            if (argument)
              await withActive((signal) => switchModel(argument, signal));
            notify(
              `Model: ${model}\nConfigured: ${Object.keys(settings.models).join(", ")}`,
            );
            break;
          case "/cost":
            notify(
              `${agent.usage.inputTokens} input / ${agent.usage.outputTokens} output tokens · estimated $${agent.estimatedCost.toFixed(4)}${agent.unpricedUsage ? " plus usage for models with unknown rates" : ""}`,
            );
            break;
          case "/login": {
            const provider = await login(authProvider(argument));
            if (provider && provider !== parseModel(model).provider)
              await withActive((signal) =>
                switchModel(defaultModels[provider], signal),
              );
            status();
            break;
          }
          case "/logout":
            await auth.logout(authProvider(argument));
            status();
            notify(
              "Stored credentials removed. Environment variables remain active.",
            );
            break;
          case "/whoami":
            await withActive((signal) => auth.refreshIdentities(signal));
            notify(auth.status());
            break;
          case "/resume": {
            const snapshot = await listSessions(argument || true);
            if (snapshot)
              await withActive((signal) =>
                restore(snapshot, undefined, signal),
              );
            break;
          }
          case "/init":
            await run(
              "Inspect the project and create or update RUNE.md at the project root with concise coding instructions, architecture, build/test commands, and conventions. Use the normal permission-gated file tools.",
            );
            break;
          default:
            notify("Unknown command. Type /help.");
        }
      } catch (error) {
        notify(`Error: ${errorMessage(error)}`);
      }
    }
  } finally {
    await mcp?.close();
    await debug.close();
    ui?.close();
    process.removeListener("SIGINT", interrupt);
  }
}

const program = new Command()
  .name("rune")
  .description("A permissioned terminal coding agent")
  .version("0.2.0")
  .option("-p, --prompt <prompt>", "Run one task without interactive approvals")
  .option("--model <provider:model>", "Override the configured model")
  .option("--yolo", "Automatically approve permission prompts")
  .option("--resume [id]", "List or restore a saved project session")
  .option("--debug", "Write redacted local debug events")
  .action(chat);

program
  .command("login")
  .description("Sign in with an API key, Google browser, or GitHub device code")
  .option("--provider <provider>", "anthropic, gemini, google, or github")
  .option("--device", "Use GitHub device-code login")
  .action(loginCommand);
program
  .command("logout")
  .description("Remove stored credentials")
  .argument("[provider]")
  .action(async (provider?: string) => {
    const auth = new AuthManager();
    await auth.logout(authProvider(provider));
    process.stdout.write(
      "Stored credentials removed. Environment variables remain active.\n",
    );
  });
program
  .command("whoami")
  .description("Show configured authentication methods")
  .action(async () => {
    const auth = new AuthManager();
    await auth.load();
    await auth.refreshIdentities();
    process.stdout.write(`${safeText(auth.status())}\n`);
  });
Promise.resolve()
  .then(() => {
    loadRuneEnvironment(import.meta.url);
    return program.parseAsync();
  })
  .catch((error: unknown) => {
    process.stderr.write(`Error: ${safeText(errorMessage(error))}\n`);
    process.exitCode = 1;
  });
