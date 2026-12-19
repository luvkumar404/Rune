import {
  GoogleGenAI,
  type Content,
  type Part,
  type GenerateContentResponse,
  type FunctionDeclaration,
} from "@google/genai";
import { randomUUID } from "node:crypto";
import type {
  Message,
  ModelRequest,
  ModelResponse,
  Provider,
  ToolCall,
} from "./types.js";

export function geminiMessages(messages: readonly Message[]): Content[] {
  const calls = new Map<string, ToolCall>();
  return messages
    .map((message) => {
      const parts: Part[] = [];
      for (const block of message.content) {
        if (block.type === "text")
          parts.push({ text: block.text, ...block.gemini });
        else if (block.type === "tool_call") {
          calls.set(block.id, block);
          parts.push({
            functionCall: {
              name: block.name,
              args: block.input as Record<string, unknown>,
              ...(block.gemini?.id ? { id: block.gemini.id } : {}),
            },
            ...(block.gemini?.thoughtSignature
              ? { thoughtSignature: block.gemini.thoughtSignature }
              : {}),
          });
        } else {
          const call = calls.get(block.id);
          if (!call)
            throw new Error("Missing tool call for Gemini tool response");
          parts.push({
            functionResponse: {
              name: call.name,
              response: block.isError
                ? { error: block.content }
                : { output: block.content },
              ...(call.gemini?.id ? { id: call.gemini.id } : {}),
            },
          });
        }
      }
      return { role: message.role === "assistant" ? "model" : "user", parts };
    })
    .filter((message) => message.parts.length > 0);
}

const schemaFields = new Set([
  "type",
  "description",
  "title",
  "properties",
  "required",
  "items",
  "enum",
  "minimum",
  "maximum",
  "minItems",
  "maxItems",
  "minLength",
  "maxLength",
  "anyOf",
  "oneOf",
  "additionalProperties",
  "$ref",
  "$defs",
  "definitions",
  "format",
  "pattern",
  "default",
]);
export function geminiSchema(
  schema: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (!schemaFields.has(key)) continue;
    if (key === "properties" || key === "$defs" || key === "definitions") {
      result[key] = Object.fromEntries(
        Object.entries(value as Record<string, Record<string, unknown>>).map(
          ([name, child]) => [name, geminiSchema(child)],
        ),
      );
    } else if (Array.isArray(value) && (key === "anyOf" || key === "oneOf"))
      result[key] = value.map((child) => geminiSchema(child));
    else if (
      typeof value === "object" &&
      value !== null &&
      ["items", "additionalProperties"].includes(key)
    )
      result[key] = geminiSchema(value as Record<string, unknown>);
    else result[key] = value;
  }
  return result;
}

export async function* parseSse<T>(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<T> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const events = pending.split(/\r?\n\r?\n/);
      pending = events.pop() ?? "";
      if (done && pending.trim()) events.push(pending);
      for (const event of events) {
        const data = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (data && data !== "[DONE]") yield JSON.parse(data) as T;
      }
      if (done) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

type GeminiAuth =
  | { apiKey: string }
  | {
      getToken: (
        signal: AbortSignal,
      ) => Promise<{ token: string; project: string }>;
    };
export class GeminiProvider implements Provider {
  constructor(
    readonly model: string,
    private readonly auth: GeminiAuth,
    private readonly maxTokens: number,
    readonly pricing?: { input: number; output: number },
    readonly contextLimit?: number,
  ) {}

  private async chunks(
    request: ModelRequest,
  ): Promise<AsyncIterable<GenerateContentResponse>> {
    const contents = geminiMessages(request.messages);
    const functionDeclarations: FunctionDeclaration[] = request.tools.map(
      (tool) => ({
        name: tool.name,
        description: tool.description,
        parametersJsonSchema: geminiSchema(tool.schema),
      }),
    );
    const tools = functionDeclarations.length
      ? [{ functionDeclarations }]
      : undefined;
    if ("apiKey" in this.auth) {
      const client = new GoogleGenAI({ apiKey: this.auth.apiKey });
      return client.models.generateContentStream({
        model: this.model,
        contents,
        config: {
          systemInstruction: request.system,
          tools,
          maxOutputTokens: this.maxTokens,
          abortSignal: request.signal,
          automaticFunctionCalling: { disable: true },
        },
      });
    }
    const { token, project } = await this.auth.getToken(request.signal);
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model.replace(/^models\//, ""))}:streamGenerateContent?alt=sse`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "x-goog-user-project": project,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          contents,
          systemInstruction: { parts: [{ text: request.system }] },
          tools,
          generationConfig: { maxOutputTokens: this.maxTokens },
        }),
        signal: request.signal,
        redirect: "error",
      },
    );
    if (!response.ok || !response.body)
      throw new Error(`Gemini OAuth request failed (${response.status})`);
    return parseSse<GenerateContentResponse>(response.body);
  }

  async stream(request: ModelRequest): Promise<ModelResponse> {
    const content: ModelResponse["content"] = [];
    const usage = { inputTokens: 0, outputTokens: 0 };
    let stopReason: string | undefined;
    for await (const chunk of await this.chunks(request)) {
      request.signal.throwIfAborted();
      const candidate = chunk.candidates?.[0];
      for (const part of candidate?.content?.parts ?? []) {
        if (part.functionCall?.name) {
          const call = part.functionCall;
          content.push({
            type: "tool_call",
            id: call.id ?? `call_${randomUUID().replaceAll("-", "")}`,
            name: call.name!,
            input: call.args ?? {},
            gemini: { id: call.id, thoughtSignature: part.thoughtSignature },
          });
        } else if (part.text !== undefined || part.thoughtSignature) {
          const text = part.text ?? "";
          if (text && !part.thought) request.onText(text);
          const last = content.at(-1);
          if (
            last?.type === "text" &&
            !last.gemini &&
            !part.thought &&
            !part.thoughtSignature
          )
            last.text += text;
          else
            content.push({
              type: "text",
              text,
              ...(part.thought || part.thoughtSignature
                ? {
                    gemini: {
                      thought: part.thought,
                      thoughtSignature: part.thoughtSignature,
                    },
                  }
                : {}),
            });
        }
      }
      if (chunk.usageMetadata) {
        usage.inputTokens =
          chunk.usageMetadata.promptTokenCount ?? usage.inputTokens;
        usage.outputTokens =
          (chunk.usageMetadata.candidatesTokenCount ?? 0) +
          (chunk.usageMetadata.thoughtsTokenCount ?? 0);
      }
      if (candidate?.finishReason)
        stopReason =
          candidate.finishReason === "MAX_TOKENS"
            ? "max_tokens"
            : candidate.finishReason;
    }
    if (
      !content.some(
        (block) =>
          block.type === "tool_call" || (!block.gemini?.thought && block.text),
      )
    )
      throw new Error(
        `Gemini returned no usable response (${stopReason ?? "unknown finish reason"})`,
      );
    return { content, usage, stopReason };
  }
}
