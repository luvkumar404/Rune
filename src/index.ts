import { Command } from "commander";
import { createInterface } from "node:readline/promises";
import { Agent } from "./agent/loop.js";
import { systemPrompt } from "./agent/system-prompt.js";
import { loadSettings, saveAllowRule } from "./config/settings.js";
import { Policy } from "./permissions/policy.js";
import { Sandbox } from "./permissions/sandbox.js";
import { createProvider } from "./providers/registry.js";
import { tools } from "./tools/index.js";
import { Terminal, promptApproval, safeText } from "./ui/terminal.js";
import { errorMessage } from "./utils/output.js";

interface CliOptions {
  prompt?: string;
  model?: string;
  yolo?: boolean;
}

const help = `Available commands\n  /help        Show commands\n  /clear       Clear the conversation\n  /model       Show or switch the model (anthropic:<id>)\n  /cost        Show session token usage\n  /exit        Exit mycli`;

async function chat(options: CliOptions): Promise<void> {
  const headless = options.prompt !== undefined;
  if (!headless && !process.stdin.isTTY)
    throw new Error('Use -p "<prompt>" for non-interactive execution.');
  const sandbox = await Sandbox.create(process.cwd());
  const settings = await loadSettings(sandbox.root, options.model);
  const terminal = new Terminal();
  const policy = new Policy(settings.permissions, options.yolo, (rule) =>
    saveAllowRule(settings.globalPath, rule),
  );
  let selectedModel = settings.model;
  const provider = createProvider(selectedModel, settings.maxOutputTokens);
  if (options.yolo)
    process.stderr.write(
      "Warning: --yolo automatically approves permission prompts. Deny rules still apply.\n",
    );

  const rl = headless
    ? undefined
    : createInterface({
        input: process.stdin,
        output: process.stdout,
        terminal: true,
      });
  let active: AbortController | undefined;
  let closed = false;
  const interrupt = () => {
    if (active) active.abort();
    else rl?.close();
  };
  process.on("SIGINT", interrupt);
  rl?.on("SIGINT", interrupt);
  rl?.on("close", () => {
    closed = true;
    active?.abort();
  });

  try {
    const agent = new Agent({
      provider,
      sandbox,
      tools,
      policy,
      system: await systemPrompt(sandbox),
      maxIterations: settings.maxIterations,
      emit: terminal.emit,
      approve: (action, signal) =>
        rl ? promptApproval(rl, action, signal) : Promise.resolve("deny"),
    });
    const run = async (prompt: string) => {
      active = new AbortController();
      try {
        return await agent.run(prompt, active.signal);
      } finally {
        active = undefined;
      }
    };
    if (headless) {
      const result = await run(options.prompt!);
      if (result !== "completed")
        process.exitCode = result === "cancelled" ? 130 : 1;
      return;
    }

    process.stdout.write(
      `mycli  •  ${safeText(selectedModel)}\n${safeText(sandbox.root)}\nType /help for commands. Ctrl+C cancels a turn.\n\n`,
    );
    while (!closed && rl) {
      let prompt: string;
      try {
        prompt = (await rl.question("› ")).trim();
      } catch (error) {
        if (closed) break;
        throw error;
      }
      if (!prompt) continue;
      if (prompt === "/exit") break;
      if (prompt === "/help") {
        process.stdout.write(`${help}\n`);
        continue;
      }
      if (prompt === "/clear") {
        agent.clear();
        process.stdout.write("Conversation cleared.\n");
        continue;
      }
      if (prompt === "/cost") {
        process.stdout.write(
          `Session usage: ${agent.usage.inputTokens} input / ${agent.usage.outputTokens} output tokens\n`,
        );
        continue;
      }
      if (prompt === "/model" || prompt.startsWith("/model ")) {
        const requested = prompt.slice("/model".length).trim();
        if (requested) {
          try {
            agent.setProvider(
              createProvider(requested, settings.maxOutputTokens),
            );
            selectedModel = requested;
          } catch (error) {
            process.stderr.write(`${safeText(errorMessage(error))}\n`);
          }
        }
        process.stdout.write(`Model: ${safeText(selectedModel)}\n`);
        continue;
      }
      try {
        await run(prompt);
      } catch (error) {
        process.stderr.write(`Error: ${safeText(errorMessage(error))}\n`);
      }
      process.stdout.write("\n");
    }
  } finally {
    rl?.close();
    process.removeListener("SIGINT", interrupt);
  }
}

const program = new Command()
  .name("mycli")
  .description("A permissioned terminal coding agent")
  .version("0.1.0")
  .option("-p, --prompt <prompt>", "Run one task without interactive approvals")
  .option("--model <provider:model>", "Override the configured model")
  .option("--yolo", "Automatically approve permission prompts")
  .action(chat);

program.parseAsync().catch((error: unknown) => {
  process.stderr.write(`Error: ${safeText(errorMessage(error))}\n`);
  process.exitCode = 1;
});
