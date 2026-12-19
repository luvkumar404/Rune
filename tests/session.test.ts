import { mkdtemp, appendFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { SessionStore, type SessionState } from "../src/session/store.js";
import { registerSecret } from "../src/utils/output.js";
import { compactHistory } from "../src/agent/context.js";
import type { Message, Provider } from "../src/providers/types.js";

it("resumes the last valid checkpoint, redacts secrets, and recovers from a torn record", async () => {
  const directory = await mkdtemp(join(tmpdir(), "mycli-sessions-"));
  try {
    const store = new SessionStore(directory);
    const id = store.createId();
    registerSecret("test-session-secret");
    const state: SessionState = {
      model: "anthropic:test",
      history: [
        {
          role: "user",
          content: [{ type: "text", text: "key test-session-secret" }],
        },
      ],
      usage: { inputTokens: 1, outputTokens: 2 },
      estimatedCost: 0.01,
      unpricedUsage: false,
      todos: [{ text: "verify", status: "completed" }],
    };
    await store.checkpoint(id, directory, state);
    const path = join(directory, `${id}.jsonl`);
    await appendFile(path, "{incomplete");
    expect((await store.load(id)).history[0]?.content[0]).toMatchObject({
      text: "key [REDACTED]",
    });
    await store.checkpoint(id, directory, { ...state, model: "gemini:test" });
    expect((await store.load(id)).model).toBe("gemini:test");
    expect(await store.list(directory)).toHaveLength(1);
    expect(await store.list("different root")).toHaveLength(0);
    expect(await readFile(path, "utf8")).not.toContain("test-session-secret");
    await expect(store.load("../secret")).rejects.toThrow("Invalid session ID");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("compacts conversation history without separating retained tool calls from results", async () => {
  const history: Message[] = [
    { role: "user", content: [{ type: "text", text: "Inspect" }] },
    { role: "assistant", content: [{ type: "text", text: "old" }] },
    { role: "user", content: [{ type: "text", text: "Fix" }] },
    {
      role: "assistant",
      content: [
        { type: "tool_call", id: "call", name: "read_file", input: {} },
      ],
    },
    {
      role: "user",
      content: [
        { type: "tool_result", id: "call", content: "result", isError: false },
      ],
    },
    { role: "assistant", content: [{ type: "text", text: "finished" }] },
  ];
  const provider: Provider = {
    model: "mock",
    async stream() {
      return {
        content: [{ type: "text", text: "summary" }],
        usage: { inputTokens: 5, outputTokens: 2 },
      };
    },
  };
  const result = await compactHistory(
    provider,
    history,
    new AbortController().signal,
  );
  expect(result.history[0]?.content[0]).toMatchObject({
    text: "Previous conversation summary:\nsummary",
  });
  expect(result.history.slice(1)).toEqual(history.slice(2));
  expect(result.usage).toEqual({ inputTokens: 5, outputTokens: 2 });
});
