import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";
import { Agent } from "../src/agent/loop.js";
import { Sandbox } from "../src/permissions/sandbox.js";
import { Policy } from "../src/permissions/policy.js";
import { tools } from "../src/tools/index.js";
import type { ModelResponse, Provider } from "../src/providers/types.js";
import { setTimeout as delay } from "node:timers/promises";

const root = await mkdtemp(join(tmpdir(), "mycli-demo-"));
const start = performance.now();
const records: string[] = [
  JSON.stringify({
    version: 2,
    width: 90,
    height: 28,
    title: "mycli — mocked provider demo",
    timestamp: Math.floor(Date.now() / 1000),
  }),
];
function write(text: string) {
  records.push(
    JSON.stringify([
      (performance.now() - start) / 1000,
      "o",
      text.replace(/\r?\n/g, "\r\n"),
    ]),
  );
  process.stdout.write(text);
}
const responses: ModelResponse[] = [
  {
    content: [
      {
        type: "tool_call",
        id: "1",
        name: "bash",
        input: { command: "node test.cjs" },
      },
    ],
    usage: { inputTokens: 10, outputTokens: 5 },
  },
  {
    content: [
      {
        type: "tool_call",
        id: "2",
        name: "read_file",
        input: { path: "test.cjs" },
      },
    ],
    usage: { inputTokens: 10, outputTokens: 5 },
  },
  {
    content: [
      {
        type: "tool_call",
        id: "3",
        name: "edit_file",
        input: {
          path: "test.cjs",
          old_text: "actual = 1",
          new_text: "actual = 2",
        },
      },
    ],
    usage: { inputTokens: 10, outputTokens: 5 },
  },
  {
    content: [
      {
        type: "tool_call",
        id: "4",
        name: "bash",
        input: { command: "node test.cjs" },
      },
    ],
    usage: { inputTokens: 10, outputTokens: 5 },
  },
  {
    content: [
      {
        type: "text",
        text: "Updated the failing assertion. The test now exits successfully.\n",
      },
    ],
    usage: { inputTokens: 10, outputTokens: 5 },
  },
];
const provider: Provider = {
  model: "fixture",
  async stream(request) {
    await delay(400);
    const response = responses.shift();
    if (!response) throw new Error("Unexpected demo request");
    for (const block of response.content)
      if (block.type === "text") request.onText(block.text);
    return response;
  },
};
try {
  await writeFile(
    join(root, "test.cjs"),
    "const actual = 1;\nif (actual !== 2) process.exit(1);\n",
  );
  write(
    "mycli 0.2.0 · offline demonstration with mocked model\n\n› Fix the failing test\n",
  );
  const agent = new Agent({
    provider,
    sandbox: await Sandbox.create(root),
    tools,
    policy: new Policy({ allow: [], ask: [], deny: [] }),
    system: "Demo",
    maxIterations: 10,
    async approve(action) {
      write(`${action.description}\n${action.diff ?? ""}`);
      await delay(500);
      write("Approve? y (once, scripted demo)\n");
      return "once";
    },
    emit(event) {
      if (event.type === "tool_start") write(`\n[${event.call.name}]\n`);
      if (event.type === "tool_result") write(`${event.result.content}\n`);
      if (event.type === "text_delta") write(event.text);
    },
  });
  await agent.run("Fix the failing test", new AbortController().signal);
  write(
    `\nSession usage: ${agent.usage.inputTokens} input / ${agent.usage.outputTokens} output tokens\n`,
  );
  await mkdir("docs", { recursive: true });
  await writeFile("docs/demo.cast", `${records.join("\n")}\n`);
} finally {
  await rm(root, { recursive: true, force: true });
}
