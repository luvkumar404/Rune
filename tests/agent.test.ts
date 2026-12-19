import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Agent } from "../src/agent/loop.js";
import { Sandbox } from "../src/permissions/sandbox.js";
import {
  Policy,
  type Action,
  type Approval,
} from "../src/permissions/policy.js";
import type {
  ModelResponse,
  Provider,
  ToolCall,
} from "../src/providers/types.js";
import { tools } from "../src/tools/index.js";
import { anthropicMessages } from "../src/providers/anthropic.js";
import { taskTool } from "../src/agent/subagent.js";

let root: string;
let sandbox: Sandbox;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mycli-agent-"));
  sandbox = await Sandbox.create(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function call(id: string, name: string, input: unknown): ToolCall {
  return { type: "tool_call", id, name, input };
}

const response = (...content: ModelResponse["content"]): ModelResponse => ({
  content,
  usage: { inputTokens: 10, outputTokens: 5 },
});

function mockProvider(...responses: ModelResponse[]): Provider {
  return {
    model: "mock",
    async stream(request) {
      const next = responses.shift();
      if (!next) throw new Error("Unexpected model request");
      for (const block of next.content)
        if (block.type === "text") request.onText(block.text);
      return next;
    },
  };
}

describe("agent loop", () => {
  it("runs an isolated sub-agent with shared permissions and accounts for its token use", async () => {
    const provider = mockProvider(
      response(call("delegate", "task", { prompt: "Inspect the project" })),
      response({ type: "text", text: "Sub-agent summary" }),
      response({ type: "text", text: "Done" }),
    );
    const policy = new Policy({ allow: [], ask: [], deny: [] });
    const settings = {
      sandbox,
      policy,
      system: "test",
      maxIterations: 5,
      approve: async () => "deny" as const,
      emit: () => {},
    };
    const definitions = [...tools];
    definitions.push(taskTool(() => agent, settings, definitions));
    const agent = new Agent({ ...settings, provider, tools: definitions });
    expect(await agent.run("Delegate", new AbortController().signal)).toBe(
      "completed",
    );
    expect(agent.history[2]?.content[0]).toMatchObject({
      type: "tool_result",
      content: "Sub-agent completed:\nSub-agent summary",
    });
    expect(agent.usage).toEqual({ inputTokens: 30, outputTokens: 15 });
  });
  it("fixes a seeded failing test with permission for writes and commands", async () => {
    await writeFile(
      join(root, "test.cjs"),
      "const actual = 1;\nif (actual !== 2) process.exit(1);\n",
    );
    const approve = vi.fn<
      (action: Action, signal: AbortSignal) => Promise<Approval>
    >(async () => "once");
    const emit = vi.fn();
    const agent = new Agent({
      sandbox,
      tools,
      policy: new Policy({ allow: [], ask: [], deny: [] }),
      system: "test",
      maxIterations: 10,
      approve,
      emit,
      provider: mockProvider(
        response(call("a", "bash", { command: "node test.cjs" })),
        response(call("b", "read_file", { path: "test.cjs" })),
        response(
          call("c", "edit_file", {
            path: "test.cjs",
            old_text: "actual = 1",
            new_text: "actual = 2",
          }),
        ),
        response(call("d", "bash", { command: "node test.cjs" })),
        response({ type: "text", text: "The test passes." }),
      ),
    });
    expect(
      await agent.run("Fix the failing test", new AbortController().signal),
    ).toBe("completed");
    expect(await readFile(join(root, "test.cjs"), "utf8")).toContain(
      "actual = 2",
    );
    expect(approve).toHaveBeenCalledTimes(3);
    expect(approve.mock.calls[1]?.[0]).toMatchObject({
      tool: "edit_file",
      diff: expect.stringContaining("+const actual = 2;"),
    });
    expect(agent.history).toContainEqual({
      role: "user",
      content: [
        {
          type: "tool_result",
          id: "a",
          content: "Exit code: 1\n",
          isError: false,
        },
      ],
    });
    expect(agent.history).toContainEqual({
      role: "user",
      content: [
        {
          type: "tool_result",
          id: "d",
          content: "Exit code: 0\n",
          isError: false,
        },
      ],
    });
    expect(agent.usage).toEqual({ inputTokens: 50, outputTokens: 25 });
    expect(emit).toHaveBeenCalledWith({
      type: "text_delta",
      text: "The test passes.",
    });
  });

  it("returns denials and invalid arguments as tool results", async () => {
    const agent = new Agent({
      sandbox,
      tools,
      policy: new Policy({ allow: [], ask: [], deny: [] }),
      system: "test",
      maxIterations: 3,
      approve: async () => "deny",
      emit: () => {},
      provider: mockProvider(
        response(
          call("1", "write_file", { path: "new.txt", content: "test" }),
          call("2", "read_file", {}),
        ),
        response({ type: "text", text: "Denied" }),
      ),
    });
    await agent.run("test", new AbortController().signal);
    await expect(readFile(join(root, "new.txt"))).rejects.toThrow();
    expect(agent.history[2]?.content).toMatchObject([
      { id: "1", isError: true },
      { id: "2", isError: true },
    ]);
  });

  it("preserves tool-result pairing when cancelled during approval", async () => {
    const controller = new AbortController();
    const agent = new Agent({
      sandbox,
      tools,
      policy: new Policy({ allow: [], ask: [], deny: [] }),
      system: "test",
      maxIterations: 3,
      emit: () => {},
      approve: async () => {
        controller.abort();
        return "once";
      },
      provider: mockProvider(
        response(
          call("1", "write_file", { path: "new.txt", content: "test" }),
          call("2", "list_dir", { path: "." }),
        ),
      ),
    });
    expect(await agent.run("test", controller.signal)).toBe("cancelled");
    await expect(readFile(join(root, "new.txt"))).rejects.toThrow();
    expect(agent.history[2]?.content).toMatchObject([
      { id: "1", isError: true },
      { id: "2", isError: true },
    ]);
  });

  it("caps iterations even if the provider keeps requesting tools", async () => {
    const agent = new Agent({
      sandbox,
      tools,
      policy: new Policy({ allow: [], ask: [], deny: [] }),
      system: "test",
      maxIterations: 1,
      approve: async () => "deny",
      emit: () => {},
      provider: mockProvider(response(call("1", "list_dir", { path: "." }))),
    });
    expect(await agent.run("test", new AbortController().signal)).toBe(
      "iteration_limit",
    );
  });
});

describe("Anthropic adapter", () => {
  it("maps normalized tool calls and results to SDK blocks", () => {
    expect(
      anthropicMessages([
        { role: "assistant", content: [call("1", "read_file", { path: "a" })] },
        {
          role: "user",
          content: [
            { type: "tool_result", id: "1", content: "denied", isError: true },
          ],
        },
      ]),
    ).toEqual([
      {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: "1",
            name: "read_file",
            input: { path: "a" },
          },
        ],
      },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "1",
            content: "denied",
            is_error: true,
          },
        ],
      },
    ]);
  });
});
