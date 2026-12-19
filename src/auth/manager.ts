import {
  TokenStore,
  type AuthProvider,
  type Credentials,
} from "./token-store.js";
import { refreshAccount } from "./refresh.js";
import { googleLogin, type LoginIO } from "./loopback.js";
import { githubLogin } from "./device-code.js";
import { registerSecret } from "../utils/output.js";

export type ModelProvider = "anthropic" | "gemini";
export class AuthManager {
  private credentials: Credentials = {};
  constructor(private readonly store = new TokenStore()) {}
  async load() {
    this.credentials = await this.store.load();
  }
  key(provider: ModelProvider): string | undefined {
    const key =
      (provider === "anthropic"
        ? process.env.ANTHROPIC_API_KEY
        : process.env.GEMINI_API_KEY
      )?.trim() || this.credentials[provider];
    registerSecret(key);
    return key;
  }
  hasModel(provider: ModelProvider): boolean {
    return Boolean(
      this.key(provider) ||
      (provider === "gemini" && this.credentials.google?.project),
    );
  }
  async googleToken(signal?: AbortSignal) {
    this.credentials = await this.store.load();
    const account = this.credentials.google;
    if (!account?.project)
      throw new Error(
        "Google OAuth model access requires RUNE_GOOGLE_CLOUD_PROJECT at login.",
      );
    if (
      account.expiresAt !== undefined &&
      account.expiresAt <= Date.now() + 60_000
    )
      this.credentials = await this.store.mutate(async (credentials) => {
        if (!credentials.google)
          throw new Error("Google account was signed out");
        credentials.google = await refreshAccount(
          "google",
          credentials.google,
          signal,
        );
        return credentials;
      });
    const current = this.credentials.google;
    if (!current?.project)
      throw new Error("Google account no longer has configured model access");
    return { token: current.accessToken, project: current.project };
  }
  async refreshIdentities(signal?: AbortSignal) {
    this.credentials = await this.store.load();
    for (const provider of ["google", "github"] as const) {
      const account = this.credentials[provider];
      if (
        account?.expiresAt !== undefined &&
        account.expiresAt <= Date.now() + 60_000 &&
        account.refreshToken
      ) {
        this.credentials = await this.store.mutate(async (credentials) => {
          if (credentials[provider])
            credentials[provider] = await refreshAccount(
              provider,
              credentials[provider],
              signal,
            );
          return credentials;
        });
      }
    }
  }
  status(): string {
    const lines = ["Anthropic", "Gemini"].map(
      (name) =>
        `${name}: ${this.key(name.toLowerCase() as ModelProvider) ? "API key configured" : name === "Gemini" && this.credentials.google?.project ? "Google OAuth configured" : "not signed in"}`,
    );
    for (const provider of ["google", "github"] as const) {
      const account = this.credentials[provider];
      if (account)
        lines.push(
          `${provider}: ${account.email ?? "signed in"}${account.expiresAt && account.expiresAt < Date.now() ? " (access token expired)" : ""}`,
        );
    }
    return lines.join("\n");
  }
  async logout(provider?: AuthProvider) {
    await this.store.remove(provider);
    await this.load();
  }
  async login(
    io: LoginIO,
    signal: AbortSignal,
    method?: AuthProvider,
  ): Promise<ModelProvider | undefined> {
    if (!method) {
      const selected = (
        await io.ask(
          "Choose sign-in method (press 1–4): [1] Google browser  [2] GitHub device  [3] Anthropic API key  [4] Gemini API key",
          false,
          ["1", "2", "3", "4"],
        )
      ).trim();
      method = (
        {
          "1": "google",
          "2": "github",
          "3": "anthropic",
          "4": "gemini",
        } as const
      )[selected as "1" | "2" | "3" | "4"];
      if (!method) throw new Error("Choose a sign-in method from 1 to 4");
    }
    if (method === "google") {
      const { default: open } = await import("open");
      const account = await googleLogin(io, signal, async (url) => {
        await open(url);
      });
      this.credentials = await this.store.mutate((credentials) => ({
        ...credentials,
        google: account,
      }));
      io.notify(
        "Google account signed in." +
          (account.project
            ? " Gemini OAuth access configured."
            : " Set RUNE_GOOGLE_CLOUD_PROJECT and sign in again for Gemini OAuth access, or configure a model API key to run tasks."),
      );
      return account.project ? "gemini" : undefined;
    }
    if (method === "github") {
      const account = await githubLogin(io, signal);
      this.credentials = await this.store.mutate((credentials) => ({
        ...credentials,
        github: account,
      }));
      io.notify(
        "GitHub account signed in. Configure a model API key to run tasks.",
      );
      return undefined;
    }
    const envKey =
      method === "anthropic"
        ? process.env.ANTHROPIC_API_KEY
        : process.env.GEMINI_API_KEY;
    const key =
      envKey?.trim() || (await io.ask(`Enter ${method} API key`, true)).trim();
    if (!key) throw new Error("API key is required");
    registerSecret(key);
    const result = await fetch(
      method === "anthropic"
        ? "https://api.anthropic.com/v1/models?limit=1"
        : "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
      {
        headers:
          method === "anthropic"
            ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
            : { "x-goog-api-key": key },
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        redirect: "error",
      },
    );
    if (!result.ok)
      throw new Error(`API key validation failed (${result.status})`);
    await result.body?.cancel();
    this.credentials = await this.store.mutate((credentials) => ({
      ...credentials,
      [method!]: key,
    }));
    io.notify(`${method} API key validated and saved.`);
    return method;
  }
}
