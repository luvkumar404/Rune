import { readFile, mkdir, writeFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { z } from "zod";
import { defaultModels, modelCatalog, type ModelInfo } from "./models.js";
import { runeHome } from "./paths.js";

const mcpServerSchema = z.discriminatedUnion("transport", [
  z.object({
    transport: z.literal("stdio"),
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    env: z.record(z.string(), z.string()).default({}),
  }),
  z.object({
    transport: z.literal("http"),
    url: z.string().url(),
    headers: z.record(z.string(), z.string()).default({}),
  }),
]);
export type McpServerConfig = z.infer<typeof mcpServerSchema>;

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
    models: z
      .record(
        z.string(),
        z.object({
          contextLimit: z.number().int().min(1000),
          input: z.number().nonnegative(),
          output: z.number().nonnegative(),
        }),
      )
      .optional(),
    mcpServers: z.record(z.string(), mcpServerSchema).optional(),
    compactThreshold: z.number().min(0.4).max(0.95).optional(),
  })
  .passthrough();

export type Rules = z.infer<typeof rulesSchema>;
export interface Settings {
  model: string;
  maxIterations: number;
  maxOutputTokens: number;
  permissions: Rules;
  globalPath: string;
  models: Record<string, ModelInfo>;
  mcpServers: Record<string, McpServerConfig>;
  compactThreshold: number;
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
  const globalPath = join(runeHome(), "settings.json");
  const projectPath = join(root, ".rune", "settings.json");
  const legacyProjectPath = join(root, ".mycli", "settings.json");
  const [global, project] = await Promise.all([
    readSettings(globalPath),
    readSettings(existsSync(projectPath) ? projectPath : legacyProjectPath),
  ]);
  return {
    model:
      modelOverride ?? project.model ?? global.model ?? defaultModels.anthropic,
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
    models: { ...modelCatalog, ...global.models, ...project.models },
    mcpServers: { ...global.mcpServers, ...project.mcpServers },
    compactThreshold:
      project.compactThreshold ?? global.compactThreshold ?? 0.8,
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
