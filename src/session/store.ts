import {
  appendFile,
  mkdir,
  open,
  readFile,
  readdir,
  stat,
  chmod,
} from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { todoSchema } from "../tools/todo.js";
import { redactValue } from "../utils/output.js";
import { mycliHome } from "../config/paths.js";

const text = z.object({
  type: z.literal("text"),
  text: z.string(),
  gemini: z
    .object({
      thought: z.boolean().optional(),
      thoughtSignature: z.string().optional(),
    })
    .optional(),
});
const call = z.object({
  type: z.literal("tool_call"),
  id: z.string(),
  name: z.string(),
  input: z.unknown(),
  gemini: z
    .object({
      id: z.string().optional(),
      thoughtSignature: z.string().optional(),
    })
    .optional(),
});
const result = z.object({
  type: z.literal("tool_result"),
  id: z.string(),
  content: z.string(),
  isError: z.boolean(),
});
const message = z.discriminatedUnion("role", [
  z.object({
    role: z.literal("user"),
    content: z.array(z.union([text, result])),
  }),
  z.object({
    role: z.literal("assistant"),
    content: z.array(z.union([text, call])),
  }),
]);
const snapshotSchema = z.object({
  version: z.literal(1),
  id: z.string(),
  root: z.string(),
  model: z.string(),
  updatedAt: z.string(),
  history: z.array(message),
  usage: z.object({
    inputTokens: z.number().nonnegative(),
    outputTokens: z.number().nonnegative(),
  }),
  estimatedCost: z.number().nonnegative(),
  unpricedUsage: z.boolean(),
  todos: z.array(todoSchema),
});
export type SessionSnapshot = z.infer<typeof snapshotSchema>;
export type SessionState = Omit<
  SessionSnapshot,
  "version" | "id" | "root" | "updatedAt"
>;

export class SessionStore {
  constructor(readonly directory = join(mycliHome(), "sessions")) {}
  createId() {
    return randomUUID();
  }
  private path(id: string): string {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        id,
      )
    )
      throw new Error("Invalid session ID");
    return join(this.directory, `${id}.jsonl`);
  }
  async checkpoint(
    id: string,
    root: string,
    state: SessionState,
  ): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const path = this.path(id);
    const record: SessionSnapshot = {
      version: 1,
      id,
      root,
      updatedAt: new Date().toISOString(),
      ...redactValue(state),
    };
    let separator = "";
    try {
      const handle = await open(path, "r");
      try {
        const { size } = await handle.stat();
        if (size) {
          const last = Buffer.alloc(1);
          await handle.read(last, 0, 1, size - 1);
          if (last[0] !== 10) separator = "\n";
        }
      } finally {
        await handle.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await appendFile(path, `${separator}${JSON.stringify(record)}\n`, {
      mode: 0o600,
    });
    if (process.platform !== "win32") await chmod(path, 0o600);
  }
  async load(id: string): Promise<SessionSnapshot> {
    const raw = await readFile(this.path(id), "utf8");
    // A crash can leave the final record incomplete; use the last valid checkpoint.
    const lines = raw.trimEnd().split("\n");
    for (let index = lines.length - 1; index >= 0; index--) {
      try {
        const parsed = snapshotSchema.safeParse(JSON.parse(lines[index]!));
        if (parsed.success && parsed.data.id === id) return parsed.data;
      } catch {
        /* Skip an incomplete record. */
      }
    }
    throw new Error("No valid session checkpoint");
  }
  async list(root?: string): Promise<SessionSnapshot[]> {
    let files: string[];
    try {
      files = await readdir(this.directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const candidates = await Promise.all(
      files
        .filter((file) => file.endsWith(".jsonl"))
        .map(async (file) => ({
          file,
          modified: (await stat(join(this.directory, file))).mtimeMs,
        })),
    );
    const sessions: SessionSnapshot[] = [];
    for (const { file } of candidates.sort((a, b) => b.modified - a.modified)) {
      try {
        const session = await this.load(file.slice(0, -6));
        if (!root || session.root === root) sessions.push(session);
      } catch {
        /* Ignore invalid files. */
      }
    }
    return sessions;
  }
}
