import Anthropic from "@anthropic-ai/sdk";
import type {
  Message,
  ModelRequest,
  ModelResponse,
  Provider,
} from "./types.js";

export function anthropicMessages(
  messages: readonly Message[],
): Anthropic.MessageParam[] {
  return messages
    .map((message): Anthropic.MessageParam => ({
      role: message.role,
      content: message.content
        .filter(
          (block) =>
            block.type !== "text" ||
            (!block.gemini?.thought && block.text.length > 0),
        )
        .map((block) => {
          switch (block.type) {
            case "text":
              return { type: "text", text: block.text };
            case "tool_call":
              return {
                type: "tool_use",
                id: block.id,
                name: block.name,
                input: block.input,
              };
            case "tool_result":
              return {
                type: "tool_result",
                tool_use_id: block.id,
                content: block.content,
                is_error: block.isError,
              };
          }
        }),
    }))
    .filter((message) => message.content.length > 0);
}

export class AnthropicProvider implements Provider {
  private readonly client: Anthropic;

  constructor(
    readonly model: string,
    apiKey: string,
    private readonly maxTokens: number,
    readonly pricing?: { input: number; output: number },
    readonly contextLimit?: number,
  ) {
    this.client = new Anthropic({ apiKey, authToken: null });
  }

  async stream(request: ModelRequest): Promise<ModelResponse> {
    const stream = this.client.messages.stream(
      {
        model: this.model,
        max_tokens: this.maxTokens,
        system: [
          {
            type: "text",
            text: request.system,
            cache_control: { type: "ephemeral" },
          },
        ],
        messages: anthropicMessages(request.messages),
        tools: request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          input_schema: { ...tool.schema, type: "object" },
        })),
      },
      { signal: request.signal },
    );

    stream.on("text", request.onText);
    const response = await stream.finalMessage();
    const content: ModelResponse["content"] = [];
    for (const block of response.content) {
      if (block.type === "text")
        content.push({ type: "text", text: block.text });
      if (block.type === "tool_use") {
        content.push({
          type: "tool_call",
          id: block.id,
          name: block.name,
          input: block.input,
        });
      }
    }
    return {
      content,
      usage: {
        inputTokens:
          response.usage.input_tokens +
          (response.usage.cache_read_input_tokens ?? 0) +
          (response.usage.cache_creation_input_tokens ?? 0),
        outputTokens: response.usage.output_tokens,
      },
      stopReason: response.stop_reason ?? undefined,
    };
  }
}
