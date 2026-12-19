import { z } from "zod";
import { defineTool, type ToolDef } from "../tools/types.js";
import { Agent, type AgentOptions } from "./loop.js";

export function taskTool(
  parent: () => Agent,
  options: Omit<AgentOptions, "provider" | "tools" | "checkpoint">,
  tools: readonly ToolDef[],
): ToolDef {
  return defineTool({
    name: "task",
    description:
      "Delegate a discrete coding task to an isolated agent conversation. The same project and permission policies apply. Returns a summary.",
    schema: z.object({ prompt: z.string().min(1) }),
    permission: "allow",
    async prepare({ prompt }, context) {
      return {
        action: { description: "Delegate task" },
        async execute() {
          const owner = parent();
          const child = new Agent({
            ...options,
            checkpoint: undefined,
            provider: owner.provider,
            tools: tools.filter((tool) => tool.name !== "task"),
            system: `${options.system}\nYou are a delegated agent. Return a concise summary of work, findings, changes, and verification.`,
            emit: (event) => {
              if (
                event.type === "permission_request" ||
                event.type === "tool_start" ||
                event.type === "tool_result"
              )
                options.emit(event);
            },
          });
          try {
            const status = await child.run(prompt, context.signal);
            const last = child.history.findLast(
              (message) => message.role === "assistant",
            );
            const summary = last?.content
              .flatMap((block) =>
                block.type === "text" && !block.gemini?.thought
                  ? [block.text]
                  : [],
              )
              .join("\n");
            return `Sub-agent ${status}:\n${summary || "No final summary was produced."}`;
          } finally {
            owner.account(child.usage, child.provider);
          }
        },
      };
    },
  });
}
