import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { expect, it } from "vitest";

const exec = promisify(execFile);

it("runs the CLI through a local streamed model fixture and resumes its saved session", async () => {
  const root = await mkdtemp(join(tmpdir(), "rune-e2e-"));
  const project = join(root, "project");
  const home = join(root, "state");
  await mkdir(project);
  await writeFile(join(project, "sample.txt"), "fixture content");
  const requests: unknown[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(chunks).toString()));
    const first = requests.length === 1;
    const event = (type: string, data: object) =>
      response.write(
        `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
      );
    response.writeHead(200, { "content-type": "text/event-stream" });
    event("message_start", {
      message: {
        id: "msg_fixture",
        type: "message",
        role: "assistant",
        model: "claude-test",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 0 },
      },
    });
    if (first) {
      event("content_block_start", {
        index: 0,
        content_block: {
          type: "tool_use",
          id: "toolu_fixture",
          name: "read_file",
          input: {},
        },
      });
      event("content_block_delta", {
        index: 0,
        delta: {
          type: "input_json_delta",
          partial_json: '{"path":"sample.txt"}',
        },
      });
    } else {
      event("content_block_start", {
        index: 0,
        content_block: { type: "text", text: "" },
      });
      event("content_block_delta", {
        index: 0,
        delta: {
          type: "text_delta",
          text:
            requests.length === 2
              ? "Read the fixture successfully."
              : "Resumed successfully.",
        },
      });
    }
    event("content_block_stop", { index: 0 });
    event("message_delta", {
      delta: {
        stop_reason: first ? "tool_use" : "end_turn",
        stop_sequence: null,
      },
      usage: { output_tokens: 5 },
    });
    event("message_stop", {});
    response.end();
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("No local fixture address");
    const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
    const loader = pathToFileURL(
      createRequire(import.meta.url).resolve("tsx"),
    ).href;
    const envFile = join(root, "rune.env");
    await writeFile(
      envFile,
      `ANTHROPIC_API_KEY=rune-test-key\nANTHROPIC_BASE_URL=http://127.0.0.1:${address.port}\n`,
    );
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      RUNE_HOME: home,
      RUNE_ENV_FILE: envFile,
    };
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_BASE_URL;
    const run = (args: string[]) =>
      exec(process.execPath, ["--import", loader, entry, ...args], {
        cwd: project,
        env,
        timeout: 15_000,
      });
    const first = await run([
      "--model",
      "anthropic:claude-test",
      "--debug",
      "-p",
      "Read sample.txt",
    ]);
    expect(first.stdout).toContain("Read the fixture successfully.");
    expect(first.stderr).toContain("[read_file]");
    expect(JSON.stringify(requests[1])).toContain("fixture content");
    const [file] = await readdir(join(home, "sessions"));
    expect(file).toBeTruthy();
    const id = file!.slice(0, -6);
    const second = await run(["--resume", id, "-p", "Continue"]);
    expect(second.stdout).toContain("Resumed successfully.");
    expect(JSON.stringify(requests[2])).toContain(
      "Read the fixture successfully.",
    );
    expect(await readFile(join(home, "sessions", file!), "utf8")).not.toContain(
      "rune-test-key",
    );
    expect(await readFile(join(home, "debug.log"), "utf8")).not.toContain(
      "rune-test-key",
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
