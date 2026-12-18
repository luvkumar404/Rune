import { z } from "zod";
import { defineTool } from "./types.js";
import { runProcess } from "./process.js";

export const bashTool = defineTool({
  name: "bash",
  description:
    "Run a shell command from the project root (native command shell on Windows). Requires permission; returns exit code and output.",
  schema: z.object({
    command: z.string().min(1),
    timeout_ms: z.number().int().min(100).max(300_000).default(60_000),
  }),
  permission: "ask",
  async prepare({ command, timeout_ms }, context) {
    return {
      action: { scope: command, description: `Run command: ${command}` },
      async execute() {
        const result = await runProcess({
          executable: command,
          args: [],
          cwd: context.sandbox.root,
          timeoutMs: timeout_ms,
          signal: context.signal,
          shell: true,
        });
        return `${result.timedOut ? "Command timed out" : `Exit code: ${result.code ?? "terminated"}`}\n${result.output}`;
      },
    };
  },
});
