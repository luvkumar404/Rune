import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Ajv } from "ajv";
import { createHash } from "node:crypto";
import type { McpServerConfig } from "../config/settings.js";
import type { Action, Approval, Policy } from "../permissions/policy.js";
import type { ToolDef } from "../tools/types.js";
import { registerSecret, truncate } from "../utils/output.js";

export class McpConnections {
  readonly tools: ToolDef[] = [];
  private readonly clients: Client[] = [];
  async connect(
    servers: Record<string, McpServerConfig>,
    cwd: string,
    policy: Policy,
    approve: (action: Action) => Promise<Approval>,
    notify: (text: string) => void,
    signal: AbortSignal,
  ) {
    for (const [name, config] of Object.entries(servers)) {
      signal.throwIfAborted();
      const description =
        config.transport === "stdio"
          ? `Start MCP server ${name}: ${config.command} ${config.args.join(" ")}`
          : `Connect MCP server ${name}: ${config.url}`;
      const scope = `${name}:${createHash("sha256").update(JSON.stringify(config)).digest("hex").slice(0, 16)}`;
      if (
        !(await policy.authorize(
          { tool: "mcp_connect", scope, description, defaultPermission: "ask" },
          approve,
        ))
      ) {
        notify(`MCP ${name}: connection denied`);
        continue;
      }
      const client = new Client({ name: "mycli", version: "0.2.0" });
      try {
        let transport;
        if (config.transport === "stdio") {
          for (const [key, value] of Object.entries(config.env))
            if (/key|token|secret|password|credential/i.test(key))
              registerSecret(value);
          transport = new StdioClientTransport({
            command: config.command,
            args: config.args,
            env: config.env,
            cwd,
            stderr: "ignore",
          });
        } else {
          const url = new URL(config.url);
          if (
            !["http:", "https:"].includes(url.protocol) ||
            url.username ||
            url.password
          )
            throw new Error("Invalid MCP HTTP endpoint");
          for (const [key, value] of Object.entries(config.headers))
            if (/key|token|secret|password|authorization|cookie/i.test(key))
              registerSecret(value);
          transport = new StreamableHTTPClientTransport(url, {
            requestInit: { headers: config.headers },
          });
        }
        await client.connect(transport, { signal, timeout: 15_000 });
        const discovered: ToolDef[] = [];
        let cursor: string | undefined;
        do {
          const list = await client.listTools(cursor ? { cursor } : undefined, {
            signal,
            timeout: 15_000,
          });
          for (const tool of list.tools) {
            const exposedName = `mcp_${name}_${tool.name}`
              .replace(/[^a-zA-Z0-9_-]/g, "_")
              .slice(0, 64);
            if (
              [...this.tools, ...discovered].some(
                (entry) => entry.name === exposedName,
              )
            )
              throw new Error(`Duplicate MCP tool ${exposedName}`);
            const schema = tool.inputSchema;
            const ajv = new Ajv({
              strict: false,
              allErrors: true,
              validateFormats: false,
            });
            const validate = ajv.compile(schema);
            discovered.push({
              name: exposedName,
              description: tool.description ?? `Call ${name}/${tool.name}`,
              jsonSchema: schema,
              async prepare(input, context) {
                if (!validate(input))
                  throw new Error(
                    "MCP tool arguments do not match its input schema",
                  );
                return {
                  action: {
                    tool: exposedName,
                    description: `Call ${name}/${tool.name}\n${truncate(JSON.stringify(input))}`,
                    defaultPermission: "ask",
                  },
                  async execute() {
                    const result = await client.callTool(
                      {
                        name: tool.name,
                        arguments: input as Record<string, unknown>,
                      },
                      undefined,
                      { signal: context.signal, timeout: 60_000 },
                    );
                    const output = JSON.stringify(result);
                    if (result.isError) throw new Error(truncate(output));
                    return truncate(output);
                  },
                };
              },
            });
          }
          cursor = list.nextCursor;
        } while (cursor);
        this.tools.push(...discovered);
        this.clients.push(client);
        notify(`MCP ${name}: ${discovered.length} tools available`);
      } catch {
        await client.close().catch(() => {});
        notify(`MCP ${name}: connection or tool discovery failed`);
      }
    }
  }
  async close() {
    await Promise.allSettled(this.clients.map((client) => client.close()));
    this.clients.length = 0;
    this.tools.length = 0;
  }
}
