import { readFile, chmod, mkdir, open, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { registerSecret } from "../utils/output.js";
import { writePrivateFile } from "../utils/private-file.js";
import { runeHome } from "../config/paths.js";

export const accountSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
  expiresAt: z.number().optional(),
  clientId: z.string().min(1),
  clientSecret: z.string().optional(),
  email: z.string().optional(),
  project: z.string().optional(),
});
const schema = z.object({
  anthropic: z.string().optional(),
  gemini: z.string().optional(),
  google: accountSchema.optional(),
  github: accountSchema.optional(),
});
export type Account = z.infer<typeof accountSchema>;
export type Credentials = z.infer<typeof schema>;
export type AuthProvider = Exclude<keyof Credentials, "anthropic">;

export class TokenStore {
  constructor(readonly path = join(runeHome(), "auth.json")) {}

  async load(): Promise<Credentials> {
    let raw: string;
    try {
      raw = await readFile(this.path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw new Error("Could not read stored credentials");
    }
    try {
      const credentials = schema.parse(JSON.parse(raw));
      if (process.platform !== "win32") await chmod(this.path, 0o600);
      this.register(credentials);
      return credentials;
    } catch {
      throw new Error(
        "Invalid or inaccessible credential store. Run rune logout or repair auth.json.",
      );
    }
  }

  async save(credentials: Credentials): Promise<void> {
    this.register(credentials);
    await writePrivateFile(
      this.path,
      `${JSON.stringify(credentials, null, 2)}\n`,
    );
  }

  async remove(provider?: AuthProvider): Promise<void> {
    await this.mutate((credentials) => {
      if (!provider) return {};
      delete credentials[provider];
      return credentials;
    }, Boolean(provider));
  }

  async mutate(
    update: (credentials: Credentials) => Credentials | Promise<Credentials>,
    loadExisting = true,
  ): Promise<Credentials> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const lock = `${this.path}.lock`;
    const deadline = Date.now() + 35_000;
    while (true) {
      let handle;
      try {
        handle = await open(lock, "wx", 0o600);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const info = await stat(lock).catch(() => undefined);
        if (info && Date.now() - info.mtimeMs > 120_000) {
          await rm(lock, { force: true });
          continue;
        }
        if (Date.now() >= deadline)
          throw new Error("Credential storage is busy; try again");
        await delay(100);
        continue;
      }
      try {
        const credentials = await update(loadExisting ? await this.load() : {});
        await this.save(credentials);
        return credentials;
      } finally {
        await handle.close();
        await rm(lock, { force: true });
      }
    }
  }

  private register(credentials: Credentials): void {
    registerSecret(credentials.anthropic);
    registerSecret(credentials.gemini);
    for (const account of [credentials.google, credentials.github]) {
      registerSecret(account?.accessToken);
      registerSecret(account?.refreshToken);
      registerSecret(account?.clientSecret);
    }
  }
}
