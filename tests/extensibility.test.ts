import { afterEach, expect, it, vi } from "vitest";
import { McpConnections } from "../src/mcp/client.js";
import { Policy } from "../src/permissions/policy.js";
import { Sandbox } from "../src/permissions/sandbox.js";
import { webFetchTool } from "../src/tools/web.js";
import { todoTool, type Todo } from "../src/tools/todo.js";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

afterEach(() => vi.unstubAllGlobals());
it("discovers an MCP stdio tool and gates invocation with the permission policy", async () => {
  const mcp = new McpConnections();
  const policy = new Policy({ allow: [], ask: [], deny: [] });
  const signal = AbortSignal.timeout(15_000);
  try {
    await mcp.connect(
      {
        fixture: {
          transport: "stdio",
          command: process.execPath,
          args: [
            fileURLToPath(
              new URL("./fixtures/mcp-server.mjs", import.meta.url),
            ),
          ],
          env: {},
        },
      },
      process.cwd(),
      policy,
      async () => "once",
      () => {},
      signal,
    );
    expect(mcp.tools).toHaveLength(1);
    const tool = mcp.tools[0]!;
    expect(tool.name).toBe("mcp_fixture_echo");
    const context = {
      sandbox: await Sandbox.create(process.cwd()),
      filesRead: new Map(),
      signal,
    };
    await expect(tool.prepare({}, context)).rejects.toThrow("arguments");
    const prepared = await tool.prepare({ text: "MCP works" }, context);
    expect(policy.decision(prepared.action)).toBe("ask");
    expect(await policy.authorize(prepared.action, async () => "deny")).toBe(
      false,
    );
    expect(await prepared.execute()).toContain("MCP works");
  } finally {
    await mcp.close();
  }
}, 20_000);

it("maintains todos and fetches web text only when executed", async () => {
  const todos: Todo[] = [];
  const context = {
    sandbox: await Sandbox.create(process.cwd()),
    filesRead: new Map(),
    signal: new AbortController().signal,
    todos,
  };
  const prepared = await todoTool.prepare(
    { todos: [{ text: "Inspect", status: "completed" }] },
    context,
  );
  await prepared.execute();
  expect(todos[0]?.status).toBe("completed");
  const fetchMock = vi.fn(
    async () =>
      new Response(
        "<html><h1>Hello</h1><script>bad()</script><p>World</p></html>",
        { headers: { "content-type": "text/html" } },
      ),
  );
  vi.stubGlobal("fetch", fetchMock);
  const web = await webFetchTool.prepare(
    { url: "https://example.com" },
    context,
  );
  expect(web.action.defaultPermission).toBe("ask");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await web.execute()).toBe("Hello\nWorld");
});

it("connects to a local Streamable HTTP MCP server", async () => {
  const server = new Server(
    { name: "http-fixture", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [{ name: "ping", inputSchema: { type: "object" } }],
  }));
  server.setRequestHandler(CallToolRequestSchema, async () => ({
    content: [{ type: "text", text: "pong" }],
  }));
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: randomUUID,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  const http = createServer((request, response) => {
    void transport.handleRequest(request, response);
  });
  const connections = new McpConnections();
  try {
    await new Promise<void>((resolve, reject) => {
      http.once("error", reject);
      http.listen(0, "127.0.0.1", resolve);
    });
    const address = http.address();
    if (!address || typeof address === "string")
      throw new Error("No local address");
    const signal = AbortSignal.timeout(15_000);
    await connections.connect(
      {
        local: {
          transport: "http",
          url: `http://127.0.0.1:${address.port}/mcp`,
          headers: {},
        },
      },
      process.cwd(),
      new Policy({ allow: [], ask: [], deny: [] }),
      async () => "once",
      () => {},
      signal,
    );
    expect(connections.tools).toHaveLength(1);
    const prepared = await connections.tools[0]!.prepare(
      {},
      {
        sandbox: await Sandbox.create(process.cwd()),
        filesRead: new Map(),
        signal,
      },
    );
    expect(await prepared.execute()).toContain("pong");
  } finally {
    await connections.close();
    await server.close();
    http.closeAllConnections();
    await new Promise<void>((resolve) => http.close(() => resolve()));
  }
}, 20_000);
