import {
  readFile,
  readdir,
  stat,
  writeFile,
  rename,
  mkdir,
  rm,
  chmod,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { createTwoFilesPatch } from "diff";
import { z } from "zod";
import { defineTool, type ToolContext } from "./types.js";

const pathSchema = z.string().min(1);
const MAX_FILE_BYTES = 2 * 1024 * 1024;

async function readText(path: string): Promise<string> {
  const info = await stat(path);
  if (!info.isFile()) throw new Error("Path is not a regular file");
  if (info.size > MAX_FILE_BYTES)
    throw new Error("File exceeds the 2 MiB text file limit");
  const bytes = await readFile(path);
  if (bytes.length > MAX_FILE_BYTES)
    throw new Error("File exceeds the 2 MiB text file limit");
  if (bytes.includes(0)) throw new Error("Binary files are unsupported");
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    bytes,
  );
}

function fingerprint(contents: string): string {
  return createHash("sha256").update(contents).digest("hex");
}

async function readExisting(path: string): Promise<string | undefined> {
  try {
    return await readText(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function requireRead(
  path: string,
  context: ToolContext,
): Promise<string | undefined> {
  const previous = await readExisting(path);
  if (
    previous !== undefined &&
    context.filesRead.get(path) !== fingerprint(previous)
  ) {
    throw new Error("Read the current file with read_file before modifying it");
  }
  return previous;
}

async function prepareWrite(
  path: string,
  previous: string | undefined,
  next: string,
  context: ToolContext,
) {
  const display = context.sandbox.display(path);
  if (Buffer.byteLength(next) > MAX_FILE_BYTES)
    throw new Error("File exceeds the 2 MiB text file limit");
  return {
    action: {
      scope: display,
      description: `${previous === undefined ? "Create" : "Modify"} ${display}`,
      diff: createTwoFilesPatch(
        previous === undefined ? "/dev/null" : `a/${display}`,
        `b/${display}`,
        previous ?? "",
        next,
      ),
    },
    async execute() {
      context.signal.throwIfAborted();
      if (
        (await context.sandbox.resolve(display)) !== path ||
        (await readExisting(path)) !== previous
      ) {
        throw new Error(
          "File changed after the edit was prepared; read it again",
        );
      }
      await mkdir(dirname(path), { recursive: true });
      if ((await context.sandbox.resolve(display)) !== path)
        throw new Error("File path changed");
      const temporary = join(
        dirname(path),
        `.${basename(path)}.${randomUUID()}.tmp`,
      );
      try {
        const mode =
          previous === undefined ? 0o666 : (await stat(path)).mode & 0o777;
        await writeFile(temporary, next, { flag: "wx", mode });
        if (previous !== undefined) await chmod(temporary, mode);
        context.signal.throwIfAborted();
        if (
          (await context.sandbox.resolve(display)) !== path ||
          (await readExisting(path)) !== previous
        ) {
          throw new Error("File changed before the edit could be applied");
        }
        await rename(temporary, path);
      } finally {
        await rm(temporary, { force: true });
      }
      context.filesRead.set(path, fingerprint(next));
      return `Saved ${display}`;
    },
  };
}

export const readFileTool = defineTool({
  name: "read_file",
  description:
    "Read a UTF-8 file with 1-based line numbers. Use offset and limit to read sections.",
  schema: z.object({
    path: pathSchema,
    offset: z.number().int().min(1).default(1),
    limit: z.number().int().min(1).max(2000).default(200),
  }),
  permission: "allow",
  async prepare({ path, offset, limit }, context) {
    const target = await context.sandbox.resolve(path);
    const display = context.sandbox.display(target);
    return {
      action: { scope: display, description: `Read ${display}` },
      async execute() {
        const text = await readText(await context.sandbox.resolve(display));
        context.filesRead.set(target, fingerprint(text));
        const lines = text.split(/\r?\n/);
        const selected = lines.slice(offset - 1, offset - 1 + limit);
        return `${display} (${lines.length} lines)\n${selected.map((line, index) => `${offset + index}: ${line}`).join("\n")}`;
      },
    };
  },
});

export const listDirTool = defineTool({
  name: "list_dir",
  description: "List entries in a directory within the project.",
  schema: z.object({ path: pathSchema.default(".") }),
  permission: "allow",
  async prepare({ path }, context) {
    const target = await context.sandbox.resolve(path);
    const display = context.sandbox.display(target);
    return {
      action: { scope: display, description: `List ${display}` },
      async execute() {
        const entries = await readdir(await context.sandbox.resolve(display), {
          withFileTypes: true,
        });
        return (
          entries
            .sort((a, b) => a.name.localeCompare(b.name))
            .map(
              (entry) =>
                `${entry.name}${entry.isDirectory() ? "/" : entry.isSymbolicLink() ? " @" : ""}`,
            )
            .join("\n") || "(empty directory)"
        );
      },
    };
  },
});

export const writeFileTool = defineTool({
  name: "write_file",
  description:
    "Create a file or replace its entire contents. Existing files must be read first.",
  schema: z.object({ path: pathSchema, content: z.string() }),
  permission: "ask",
  async prepare({ path, content }, context) {
    const target = await context.sandbox.resolve(path);
    return prepareWrite(
      target,
      await requireRead(target, context),
      content,
      context,
    );
  },
});

export const editFileTool = defineTool({
  name: "edit_file",
  description:
    "Replace one exact, unique occurrence of old_text in a previously read file.",
  schema: z.object({
    path: pathSchema,
    old_text: z.string().min(1),
    new_text: z.string(),
  }),
  permission: "ask",
  async prepare({ path, old_text, new_text }, context) {
    const target = await context.sandbox.resolve(path);
    const previous = await requireRead(target, context);
    if (previous === undefined) throw new Error("File does not exist");
    const index = previous.indexOf(old_text);
    if (index === -1) throw new Error("Exact text was not found");
    if (previous.indexOf(old_text, index + 1) !== -1)
      throw new Error("Exact text occurs more than once");
    return prepareWrite(
      target,
      previous,
      previous.slice(0, index) +
        new_text +
        previous.slice(index + old_text.length),
      context,
    );
  },
});
