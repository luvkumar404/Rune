import {
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
  mkdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Sandbox } from "../src/permissions/sandbox.js";
import {
  editFileTool,
  readFileTool,
  writeFileTool,
} from "../src/tools/files.js";
import type { ToolContext } from "../src/tools/types.js";
import { runProcess } from "../src/tools/process.js";
import { globTool, grepTool } from "../src/tools/search.js";

let root: string;
let context: ToolContext;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mycli-tools-"));
  context = {
    sandbox: await Sandbox.create(root),
    filesRead: new Map(),
    signal: new AbortController().signal,
  };
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("file tools", () => {
  it("shows numbered lines and a diff before writing", async () => {
    await writeFile(join(root, "sample.txt"), "hello\nworld\n");
    const read = await readFileTool.prepare(
      { path: "sample.txt", offset: 2, limit: 1 },
      context,
    );
    expect(await read.execute()).toContain("2: world");
    const edit = await editFileTool.prepare(
      { path: "sample.txt", old_text: "world", new_text: "mycli" },
      context,
    );
    expect(edit.action.diff).toContain("-world");
    expect(edit.action.diff).toContain("+mycli");
    expect(await readFile(join(root, "sample.txt"), "utf8")).toBe(
      "hello\nworld\n",
    );
    await edit.execute();
    expect(await readFile(join(root, "sample.txt"), "utf8")).toBe(
      "hello\nmycli\n",
    );
  });

  it("requires an up-to-date read of an existing file", async () => {
    const path = join(root, "sample.txt");
    await writeFile(path, "old");
    const input = { path: "sample.txt", content: "new" };
    await expect(writeFileTool.prepare(input, context)).rejects.toThrow(
      "Read the current file",
    );
    await (
      await readFileTool.prepare({ path: "sample.txt" }, context)
    ).execute();
    const edit = await writeFileTool.prepare(input, context);
    await writeFile(path, "external change");
    await expect(edit.execute()).rejects.toThrow("File changed");
    expect(await readFile(path, "utf8")).toBe("external change");
  });

  it("rejects ambiguous replacements", async () => {
    await writeFile(join(root, "sample.txt"), "one one");
    await (
      await readFileTool.prepare({ path: "sample.txt" }, context)
    ).execute();
    await expect(
      editFileTool.prepare(
        { path: "sample.txt", old_text: "one", new_text: "two" },
        context,
      ),
    ).rejects.toThrow("more than once");
  });

  it("creates a nested file only upon execution", async () => {
    const prepared = await writeFileTool.prepare(
      { path: "nested/sample.txt", content: "hello" },
      context,
    );
    await expect(readFile(join(root, "nested/sample.txt"))).rejects.toThrow();
    await prepared.execute();
    expect(await readFile(join(root, "nested/sample.txt"), "utf8")).toBe(
      "hello",
    );
  });

  it("rejects paths and directory links that escape the project", async () => {
    const project = join(root, "project");
    const outside = join(root, "outside");
    await mkdir(project);
    await mkdir(outside);
    const sandbox = await Sandbox.create(project);
    await expect(sandbox.resolve("../outside/file.txt")).rejects.toThrow(
      "outside",
    );
    await symlink(
      outside,
      join(project, "link"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await expect(sandbox.resolve("link/file.txt")).rejects.toThrow("outside");
  });
});

describe("child processes", () => {
  it("caps output and removes API keys from the child environment", async () => {
    const old = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "test-secret";
    try {
      const result = await runProcess({
        executable: process.execPath,
        args: [
          "-e",
          'console.log(process.env.ANTHROPIC_API_KEY); console.log("x".repeat(20000))',
        ],
        cwd: root,
        timeoutMs: 5000,
        signal: context.signal,
      });
      expect(result.output).toContain("undefined");
      expect(result.output).toContain("Output truncated");
      expect(result.output).not.toContain("test-secret");
    } finally {
      if (old === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = old;
    }
  });

  it("terminates a command on timeout", async () => {
    const result = await runProcess({
      executable: process.execPath,
      args: ["-e", "setInterval(() => {}, 1000)"],
      cwd: root,
      timeoutMs: 150,
      signal: context.signal,
    });
    expect(result.timedOut).toBe(true);
  });
});

describe("search tools", () => {
  it("finds files and matching lines with ripgrep", async () => {
    await writeFile(join(root, "sample.txt"), "hello\nneedle\n");
    await writeFile(join(root, "sample.js"), "needle");
    const glob = await globTool.prepare({ pattern: "*.txt" }, context);
    expect(await glob.execute()).toContain("sample.txt");
    const grep = await grepTool.prepare(
      { pattern: "needle", glob: "*.txt" },
      context,
    );
    const output = await grep.execute();
    expect(output).toContain("sample.txt:2:needle");
    expect(output).not.toContain("sample.js");
  });
});
