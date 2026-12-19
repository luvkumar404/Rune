import { expect, it, vi } from "vitest";
import { AnthropicProvider } from "../src/providers/anthropic.js";
import { GeminiProvider } from "../src/providers/gemini.js";

const fixtures = vi.hoisted(() => ({
  anthropicStream: vi.fn(),
  geminiStream: vi.fn(),
  anthropicClient: vi.fn(),
  geminiClient: vi.fn(),
}));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { stream: fixtures.anthropicStream };
    constructor(options: unknown) {
      fixtures.anthropicClient(options);
    }
  },
}));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContentStream: fixtures.geminiStream };
    constructor(options: unknown) {
      fixtures.geminiClient(options);
    }
  },
}));

it("streams Claude text and normalizes final tool calls and usage", async () => {
  const signal = new AbortController().signal;
  fixtures.anthropicStream.mockReturnValue({
    on: (_event: string, callback: (text: string) => void) => callback("Hello"),
    finalMessage: async () => ({
      content: [
        { type: "text", text: "Hello" },
        {
          type: "tool_use",
          id: "toolu_1",
          name: "read_file",
          input: { path: "a" },
        },
      ],
      usage: { input_tokens: 10, output_tokens: 2, cache_read_input_tokens: 3 },
      stop_reason: "tool_use",
    }),
  });
  const onText = vi.fn();
  const provider = new AnthropicProvider("claude-test", "fake-key", 1024);
  const result = await provider.stream({
    system: "test",
    messages: [{ role: "user", content: [{ type: "text", text: "test" }] }],
    tools: [],
    signal,
    onText,
  });
  expect(onText).toHaveBeenCalledWith("Hello");
  expect(result.content[1]).toMatchObject({
    type: "tool_call",
    id: "toolu_1",
    name: "read_file",
  });
  expect(result.usage).toEqual({ inputTokens: 13, outputTokens: 2 });
  expect(fixtures.anthropicStream).toHaveBeenCalledWith(
    expect.objectContaining({ model: "claude-test" }),
    { signal },
  );
});

it("uses Gemini SDK streaming with automatic tool execution disabled", async () => {
  const signal = new AbortController().signal;
  fixtures.geminiStream.mockImplementation(async function* () {
    yield {
      candidates: [
        { content: { parts: [{ text: "Hello" }] }, finishReason: "STOP" },
      ],
      usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 1 },
    };
  });
  const onText = vi.fn();
  const provider = new GeminiProvider(
    "gemini-test",
    { apiKey: "fake-key" },
    1024,
  );
  const result = await provider.stream({
    system: "test",
    messages: [{ role: "user", content: [{ type: "text", text: "test" }] }],
    tools: [],
    signal,
    onText,
  });
  expect(onText).toHaveBeenCalledWith("Hello");
  expect(result.usage).toEqual({ inputTokens: 7, outputTokens: 1 });
  expect(fixtures.geminiStream).toHaveBeenCalledWith(
    expect.objectContaining({
      model: "gemini-test",
      config: expect.objectContaining({
        automaticFunctionCalling: { disable: true },
        abortSignal: signal,
      }),
    }),
  );
});
