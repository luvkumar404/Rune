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
import {
  errorMessage,
  redact,
  redactValue,
  redactedStream,
  truncate,
} from "../utils/output.js";
import type { AgentEvent, TurnStatus } from "./events.js";
import { compactHistory, estimateTokens } from "./context.js";
import type { Todo } from "../tools/todo.js";

export interface AgentOptions {
  provider: Provider;
  sandbox: Sandbox;
  tools: readonly ToolDef[];
  policy: Policy;
  system: string;
  maxIterations: number;
  approve: (action: Action, signal: AbortSignal) => Promise<Approval>;
  emit: (event: AgentEvent) => void;
  compactThreshold?: number;
  checkpoint?: () => Promise<void>;
}

export class Agent {
  readonly history: Message[] = [];
  readonly usage: Usage = { inputTokens: 0, outputTokens: 0 };
  readonly todos: Todo[] = [];
  estimatedCost = 0;
  unpricedUsage = false;
  private readonly filesRead = new Map<string, string>();
  private running = false;

  constructor(private readonly options: AgentOptions) {}

  clear(): void {
    if (this.running) throw new Error("Cannot clear a running turn");
    this.history.length = 0;
    this.filesRead.clear();
    this.todos.length = 0;
  }

  setProvider(provider: Provider): void {
    if (this.running) throw new Error("Cannot change models during a turn");
    this.options.provider = provider;
  }

  get provider(): Provider {
    return this.options.provider;
  }

  account(usage: Usage, provider = this.provider): void {
    this.usage.inputTokens += usage.inputTokens;
    this.usage.outputTokens += usage.outputTokens;
    if (provider.pricing)
      this.estimatedCost +=
        (usage.inputTokens * provider.pricing.input +
          usage.outputTokens * provider.pricing.output) /
        1_000_000;
    else if (usage.inputTokens || usage.outputTokens) this.unpricedUsage = true;
    this.options.emit({ type: "usage", usage: { ...this.usage } });
  }

  async compact(signal: AbortSignal, all = false): Promise<void> {
    if (!this.history.length) return;
    this.options.emit({
      type: "notice",
      text: "Compacting conversation context…",
    });
    const result = await compactHistory(
      this.provider,
      this.history,
      signal,
      all,
    );
    this.account(result.usage);
    this.history.splice(0, this.history.length, ...redactValue(result.history));
    if (this.provider.contextLimit)
      this.options.emit({
        type: "context",
        tokens: estimateTokens(
          this.options.system,
          this.history,
          toolSchemas(this.options.tools),
        ),
        limit: this.provider.contextLimit,
      });
    await this.options.checkpoint?.();
  }

  async run(prompt: string, signal: AbortSignal): Promise<TurnStatus> {
    if (this.running) throw new Error("There is already a running turn");
    if (!prompt.trim()) throw new Error("Prompt cannot be empty");
    this.running = true;
    this.history.push({
      role: "user",
      content: [{ type: "text", text: redact(prompt) }],
    });
    let status: TurnStatus = "iteration_limit";
    const { provider, system, tools, emit, maxIterations } = this.options;
    try {
      const schemas = toolSchemas(tools);
      for (let iteration = 0; iteration < maxIterations; iteration++) {
        signal.throwIfAborted();
        if (provider.contextLimit) {
          const limit = provider.contextLimit;
          const tokens = estimateTokens(system, this.history, schemas);
          emit({ type: "context", tokens, limit });
          if (tokens >= limit * (this.options.compactThreshold ?? 0.8))
            await this.compact(signal);
          if (estimateTokens(system, this.history, schemas) >= limit * 0.95)
            throw new Error(
              "Context remains too large after compaction. Use a shorter prompt or a larger-context model.",
            );
        }
        const stream = redactedStream((text) =>
          emit({ type: "text_delta", text }),
        );
        const response = await provider.stream({
          system,
          messages: this.history,
          tools: schemas,
          signal,
          onText: stream.push,
        });
        stream.finish();
        this.account(response.usage, provider);
        signal.throwIfAborted();
        if (response.content.length === 0)
          throw new Error("Model returned an empty response");
        const content = redactValue(response.content);
        this.history.push({ role: "assistant", content });
        const calls = content.filter(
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
        await this.options.checkpoint?.();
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
      try {
        await this.options.checkpoint?.();
      } finally {
        emit({ type: "done", status });
      }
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
        todos: this.todos,
        onTodos: (todos) => emit({ type: "todo", todos: [...todos] }),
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
