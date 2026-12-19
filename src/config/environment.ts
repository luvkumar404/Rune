import { fileURLToPath } from "node:url";

export function loadRuneEnvironment(entry: string): void {
  // Anchor the default to Rune's installation so an unrelated project .env is never loaded.
  const override = process.env.RUNE_ENV_FILE?.trim();
  const path = override || fileURLToPath(new URL("../.env", entry));
  if (typeof process.loadEnvFile !== "function") return;
  try {
    process.loadEnvFile(path);
  } catch (error) {
    if (override || (error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new Error(
        "Unable to load Rune's .env file. Check its file permissions and format.",
      );
    }
  }
}
