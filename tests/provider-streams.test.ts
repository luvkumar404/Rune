import { expect, it, vi } from "vitest";
import { GeminiProvider } from "../src/providers/gemini.js";

const fixtures = vi.hoisted(() => ({
  geminiStream: vi.fn(),
  geminiClient: vi.fn(),
}));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContentStream: fixtures.geminiStream };
    constructor(options: unknown) {
      fixtures.geminiClient(options);
    }
  },
}));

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
