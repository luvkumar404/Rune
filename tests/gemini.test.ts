import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GeminiProvider,
  geminiMessages,
  geminiSchema,
} from "../src/providers/gemini.js";

afterEach(() => vi.unstubAllGlobals());
describe("Gemini adapter", () => {
  it("preserves thought signatures and correlates tool results by name and provider id", () => {
    const result = geminiMessages([
      { role: "user", content: [{ type: "text", text: "Inspect" }] },
      {
        role: "assistant",
        content: [
          {
            type: "tool_call",
            id: "local",
            name: "read_file",
            input: { path: "a" },
            gemini: { id: "wire", thoughtSignature: "signature" },
          },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", id: "local", content: "data", isError: false },
        ],
      },
    ]);
    expect(result[1]?.parts?.[0]).toEqual({
      functionCall: { name: "read_file", args: { path: "a" }, id: "wire" },
      thoughtSignature: "signature",
    });
    expect(result[2]?.parts?.[0]).toEqual({
      functionResponse: {
        name: "read_file",
        id: "wire",
        response: { output: "data" },
      },
    });
  });
  it("removes unsupported schema annotations without stripping property names", () => {
    expect(
      geminiSchema({
        type: "object",
        $schema: "draft",
        properties: { custom_name: { type: "string", examples: ["x"] } },
        required: ["custom_name"],
      }),
    ).toEqual({
      type: "object",
      properties: { custom_name: { type: "string" } },
      required: ["custom_name"],
    });
  });
  it("streams OAuth SSE chunks, collects tool calls, and tracks thinking usage", async () => {
    const chunks = [
      {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: "thinking",
                  thought: true,
                  thoughtSignature: "thought",
                },
              ],
            },
          },
        ],
      },
      { candidates: [{ content: { parts: [{ text: "Reading" }] } }] },
      {
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: { name: "read_file", args: { path: "a" } },
                  thoughtSignature: "signature",
                },
              ],
            },
            finishReason: "STOP",
          },
        ],
        usageMetadata: {
          promptTokenCount: 12,
          candidatesTokenCount: 3,
          thoughtsTokenCount: 5,
        },
      },
    ];
    const wire = chunks
      .map((chunk) => `data: ${JSON.stringify(chunk)}\r\n\r\n`)
      .join("");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < wire.length; index += 19)
          controller.enqueue(
            new TextEncoder().encode(wire.slice(index, index + 19)),
          );
        controller.close();
      },
    });
    const request = vi.fn(async () => new Response(body));
    vi.stubGlobal("fetch", request);
    const provider = new GeminiProvider(
      "gemini-test",
      {
        getToken: async () => ({
          token: "test-token",
          project: "test-project",
        }),
      },
      4096,
    );
    const onText = vi.fn();
    const result = await provider.stream({
      system: "test",
      messages: [{ role: "user", content: [{ type: "text", text: "read" }] }],
      tools: [],
      signal: new AbortController().signal,
      onText,
    });
    expect(onText).toHaveBeenCalledExactlyOnceWith("Reading");
    expect(result.content[2]).toMatchObject({
      type: "tool_call",
      id: expect.stringMatching(/^call_/),
      name: "read_file",
      gemini: { thoughtSignature: "signature" },
    });
    expect(result.usage).toEqual({ inputTokens: 12, outputTokens: 8 });
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining(":streamGenerateContent?alt=sse"),
      expect.objectContaining({
        headers: expect.objectContaining({
          "x-goog-user-project": "test-project",
        }),
      }),
    );
  });
});
