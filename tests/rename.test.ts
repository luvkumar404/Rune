import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runeEnv, runeHome } from "../src/config/paths.js";
import { loadSettings } from "../src/config/settings.js";
import { systemPrompt } from "../src/agent/system-prompt.js";
import { Sandbox } from "../src/permissions/sandbox.js";
import { redact } from "../src/utils/output.js";

const home = vi.hoisted(() => ({ path: "" }));
vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:os")>()),
  homedir: () => home.path,
}));

beforeEach(async () => {
  home.path = await mkdtemp(join(tmpdir(), "rune-rename-"));
  vi.stubEnv("RUNE_HOME", "");
  vi.stubEnv("MYCLI_HOME", "");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home.path, { recursive: true, force: true });
});

it("defaults to rune storage and preserves existing legacy sessions and credentials", async () => {
  expect(runeHome()).toBe(join(home.path, ".rune"));
  await mkdir(join(home.path, ".mycli"));
  expect(runeHome()).toBe(join(home.path, ".mycli"));
  await mkdir(join(home.path, ".rune"));
  expect(runeHome()).toBe(join(home.path, ".rune"));
  vi.stubEnv("MYCLI_HOME", join(home.path, "legacy-override"));
  expect(runeHome()).toBe(join(home.path, "legacy-override"));
  vi.stubEnv("RUNE_HOME", join(home.path, "rune-override"));
  expect(runeHome()).toBe(join(home.path, "rune-override"));
});

it("loads both versions of project configuration and instructions with rune taking precedence", async () => {
  const root = join(home.path, "project");
  await mkdir(join(root, ".mycli"), { recursive: true });
  await writeFile(
    join(root, ".mycli", "settings.json"),
    JSON.stringify({ maxIterations: 7 }),
  );
  await writeFile(join(root, "MYCLI.md"), "Legacy project instructions");
  expect((await loadSettings(root)).maxIterations).toBe(7);
  const sandbox = await Sandbox.create(root);
  expect(await systemPrompt(sandbox)).toContain("Legacy project instructions");
  await mkdir(join(root, ".rune"));
  await writeFile(
    join(root, ".rune", "settings.json"),
    JSON.stringify({ maxIterations: 12 }),
  );
  await writeFile(join(root, "RUNE.md"), "Rune project instructions");
  expect((await loadSettings(root)).maxIterations).toBe(12);
  expect(await systemPrompt(sandbox)).toContain("Rune project instructions");
  expect(await systemPrompt(sandbox)).not.toContain(
    "Legacy project instructions",
  );
});

it("accepts legacy OAuth variables and redacts secrets from both namespaces", () => {
  vi.stubEnv("RUNE_GOOGLE_CLIENT_SECRET", "");
  vi.stubEnv("MYCLI_GOOGLE_CLIENT_SECRET", "legacy-test-secret");
  expect(runeEnv("GOOGLE_CLIENT_SECRET")).toBe("legacy-test-secret");
  vi.stubEnv("RUNE_GOOGLE_CLIENT_SECRET", "rune-test-secret");
  expect(runeEnv("GOOGLE_CLIENT_SECRET")).toBe("rune-test-secret");
  expect(redact("legacy-test-secret rune-test-secret")).toBe(
    "[REDACTED] [REDACTED]",
  );
});
