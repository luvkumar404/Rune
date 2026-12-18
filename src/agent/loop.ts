import type { Action, Approval, Policy } from "../permissions/policy.js";
import type { Sandbox } from "../permissions/sandbox.js";
import type {
  Message,
  Provider,
  ToolCall,
  ToolResult,
  Usage,
} from "../providers/types.js";
import { toolSchemas } from "../tools/index.js";
import type { ToolDef } from "../tools/types.js";
import { errorMessage, redact, truncate } from "../utils/output.js";
import type { AgentEvent, TurnStatus } from "./events.js";

export interface AgentOptions {
  provider: Provider;
  sandbox: Sandbox;
  tools: readonly ToolDef[];
  policy: Policy;
  system: string;
  maxIterations: number;
  approve: (action: Action, signal: AbortSignal) => Promise<Approval>;
  emit: (event: AgentEvent) => void;
}

export class Agent {
  readonly history: Message[] = [];
  readonly usage: Usage = { inputTokens: 0, outputTokens: 0 };
  private readonly filesRead = new Map<string, string>();
  private running = false;

  constructor(private readonly options: AgentOptions) {}

  clear(): void {
    if (this.running) throw new Error("Cannot clear a running turn");
    this.history.length = 0;
    this.filesRead.clear();
  }

  setProvider(provider: Provider): void {
    if (this.running) throw new Error("Cannot change models during a turn");
    this.options.provider = provider;
  }

  async run(prompt: string, signal: AbortSignal): Promise<TurnStatus> {
    if (this.running) throw new Error("There is already a running turn");
    if (!prompt.trim()) throw new Error("Prompt cannot be empty");
    this.running = true;
    this.history.push({
      role: "user",
      content: [{ type: "text", text: prompt }],
    });
    let status: TurnStatus = "iteration_limit";
    const { provider, system, tools, emit, maxIterations } = this.options;
    try {
      const schemas = toolSchemas(tools);
      for (let iteration = 0; iteration < maxIterations; iteration++) {
        signal.throwIfAborted();
        const response = await provider.stream({
          system,
          messages: this.history,
          tools: schemas,
          signal,
          onText: (text) => emit({ type: "text_delta", text: redact(text) }),
        });
        this.usage.inputTokens += response.usage.inputTokens;
        this.usage.outputTokens += response.usage.outputTokens;
        emit({ type: "usage", usage: { ...this.usage } });
        signal.throwIfAborted();
        if (response.content.length === 0)
          throw new Error("Model returned an empty response");
        this.history.push({ role: "assistant", content: response.content });
        const calls = response.content.filter(
          (block): block is ToolCall => block.type === "tool_call",
        );
        if (calls.length === 0) {
          status =
            response.stopReason === "max_tokens" ? "output_limit" : "completed";
          break;
        }

        // Every tool call must have a corresponding result, including those skipped on cancellation.
        const results: ToolResult[] = [];
        for (const call of calls) {
          const result = signal.aborted
            ? {
                type: "tool_result" as const,
                id: call.id,
                content: "Turn cancelled before tool execution",
                isError: true,
              }
            : await this.execute(call, signal);
          results.push(result);
          emit({ type: "tool_result", result });
        }
        this.history.push({ role: "user", content: results });
        if (signal.aborted) {
          status = "cancelled";
          break;
        }
      }
      return status;
    } catch (error) {
      if (signal.aborted) {
        status = "cancelled";
        return status;
      }
      status = "error";
      throw error;
    } finally {
      this.running = false;
      emit({ type: "done", status });
    }
  }

  private async execute(
    call: ToolCall,
    signal: AbortSignal,
  ): Promise<ToolResult> {
    const { tools, sandbox, policy, approve, emit } = this.options;
    emit({ type: "tool_start", call });
    try {
      signal.throwIfAborted();
      const tool = tools.find((tool) => tool.name === call.name);
      if (!tool) throw new Error(`Unknown tool: ${call.name}`);
      const prepared = await tool.prepare(call.input, {
        sandbox,
        filesRead: this.filesRead,
        signal,
      });
      const allowed = await policy.authorize(
        prepared.action,
        async (action) => {
          signal.throwIfAborted();
          emit({ type: "permission_request", action });
          return approve(action, signal);
        },
      );
      signal.throwIfAborted();
      if (!allowed) throw new Error("Permission denied by user or policy");
      const output = await prepared.execute();
      return {
        type: "tool_result",
        id: call.id,
        content: truncate(redact(output)),
        isError: false,
      };
    } catch (error) {
      return {
        type: "tool_result",
        id: call.id,
        content: truncate(errorMessage(error)),
        isError: true,
      };
    }
  }
}
