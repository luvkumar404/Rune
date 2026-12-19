import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "vitest";
import { loadRuneEnvironment } from "../src/config/environment.js";

it("loads Rune's own .env automatically while preserving shell overrides", async () => {
  const root = await mkdtemp(join(tmpdir(), "rune-env-"));
  try {
    vi.stubEnv("RUNE_ENV_FILE", undefined);
    vi.stubEnv("RUNE_GOOGLE_CLIENT_ID", undefined);
    vi.stubEnv("RUNE_GOOGLE_CLIENT_SECRET", "shell-override");
    await writeFile(
      join(root, ".env"),
      "RUNE_GOOGLE_CLIENT_ID=test-desktop-client\nRUNE_GOOGLE_CLIENT_SECRET=file-value\n",
    );
    loadRuneEnvironment(pathToFileURL(join(root, "src", "index.ts")).href);
    expect(process.env.RUNE_GOOGLE_CLIENT_ID).toBe("test-desktop-client");
    expect(process.env.RUNE_GOOGLE_CLIENT_SECRET).toBe("shell-override");
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});
