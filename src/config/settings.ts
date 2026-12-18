import { readFile, mkdir, writeFile, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const rulesSchema = z.object({
  allow: z.array(z.string()).default([]),
  ask: z.array(z.string()).default([]),
  deny: z.array(z.string()).default([]),
});

const settingsSchema = z
  .object({
    model: z.string().min(1).optional(),
    maxIterations: z.number().int().positive().max(1000).optional(),
    maxOutputTokens: z.number().int().positive().optional(),
    permissions: rulesSchema.optional(),
  })
  .passthrough();

export type Rules = z.infer<typeof rulesSchema>;
export interface Settings {
  model: string;
  maxIterations: number;
  maxOutputTokens: number;
  permissions: Rules;
  globalPath: string;
}

export async function readSettings(path: string) {
  let contents: string;
  try {
    contents = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return settingsSchema.parse({});
    throw error;
  }
  try {
    return settingsSchema.parse(JSON.parse(contents));
  } catch {
    throw new Error(`Invalid settings file: ${path}`);
  }
}

export async function loadSettings(
  root: string,
  modelOverride?: string,
): Promise<Settings> {
  const globalPath = join(homedir(), ".mycli", "settings.json");
  const [global, project] = await Promise.all([
    readSettings(globalPath),
    readSettings(join(root, ".mycli", "settings.json")),
  ]);
  return {
    model:
      modelOverride ??
      project.model ??
      global.model ??
      "anthropic:claude-sonnet-4-6",
    maxIterations: project.maxIterations ?? global.maxIterations ?? 25,
    maxOutputTokens: project.maxOutputTokens ?? global.maxOutputTokens ?? 4096,
    permissions: {
      allow: [
        ...(global.permissions?.allow ?? []),
        ...(project.permissions?.allow ?? []),
      ],
      ask: [
        ...(global.permissions?.ask ?? []),
        ...(project.permissions?.ask ?? []),
      ],
      deny: [
        ...(global.permissions?.deny ?? []),
        ...(project.permissions?.deny ?? []),
      ],
    },
    globalPath,
  };
}

export async function saveAllowRule(path: string, rule: string): Promise<void> {
  const settings = await readSettings(path);
  const permissions = settings.permissions ?? rulesSchema.parse({});
  if (permissions.allow.includes(rule)) return;
  permissions.allow.push(rule);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(
      temporary,
      `${JSON.stringify({ ...settings, permissions }, null, 2)}\n`,
      { mode: 0o600, flag: "wx" },
    );
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
