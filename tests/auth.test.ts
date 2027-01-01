import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPkce, verifyState } from "../src/auth/pkce.js";
import { TokenStore } from "../src/auth/token-store.js";
import { refreshAccount } from "../src/auth/refresh.js";
import { githubLogin } from "../src/auth/device-code.js";
import { googleLogin } from "../src/auth/loopback.js";
import { registerSecret, redactedStream } from "../src/utils/output.js";
import { AuthManager } from "../src/auth/manager.js";
import { parseToken } from "../src/auth/http.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const io = { ask: async () => "", notify: () => {} };

describe("authentication", () => {
  it("reports a useful OAuth client error without exposing the provider response", () => {
    expect(() =>
      parseToken({
        error: "invalid_client",
        error_description: "sensitive-response",
      }),
    ).toThrow("Check the configured client ID and secret");
    expect(() =>
      parseToken({
        error: "unrecognized-error",
        error_description: "sensitive-response",
      }),
    ).toThrow("Authentication failed or permission was declined");
  });
  it("validates a pasted key before saving it and never echoes the key", async () => {
    const root = await mkdtemp(join(tmpdir(), "rune-key-"));
    try {
      vi.stubEnv("GEMINI_API_KEY", "");
      const store = new TokenStore(join(root, "auth.json"));
      const auth = new AuthManager(store);
      await auth.load();
      const ask = vi.fn(async () => "test-pasted-key");
      const notify = vi.fn();
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(new Response("", { status: 401 }))
        .mockResolvedValueOnce(Response.json({ data: [] }));
      vi.stubGlobal("fetch", fetchMock);
      await expect(
        auth.login({ ask, notify }, new AbortController().signal, "gemini"),
      ).rejects.toThrow("validation failed");
      expect(await store.load()).toEqual({});
      ask.mockResolvedValueOnce("3");
      expect(
        await auth.login({ ask, notify }, new AbortController().signal),
      ).toBe("gemini");
      expect(ask).toHaveBeenCalledWith(expect.any(String), true);
      expect(await store.load()).toEqual({ gemini: "test-pasted-key" });
      expect(JSON.stringify(notify.mock.calls)).not.toContain(
        "test-pasted-key",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("generates S256 PKCE challenges and checks state", () => {
    const pkce = createPkce();
    expect(pkce.verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(pkce.challenge).toBe(
      createHash("sha256").update(pkce.verifier).digest("base64url"),
    );
    expect(verifyState(pkce.state, pkce.state)).toBe(true);
    expect(verifyState(pkce.state, "wrong")).toBe(false);
    expect(verifyState(pkce.state, null)).toBe(false);
    expect(createPkce().state).not.toBe(pkce.state);
  });
  it("stores private credentials and merges provider updates", async () => {
    const root = await mkdtemp(join(tmpdir(), "rune-auth-"));
    try {
      const store = new TokenStore(join(root, "auth.json"));
      await Promise.all([
        store.mutate((credentials) => ({
          ...credentials,
          github: { clientId: "test", accessToken: "test-github-key" },
        })),
        store.mutate((credentials) => ({
          ...credentials,
          gemini: "test-gemini-key",
        })),
      ]);
      expect(await store.load()).toEqual({
        github: { clientId: "test", accessToken: "test-github-key" },
        gemini: "test-gemini-key",
      });
      if (process.platform !== "win32")
        expect((await stat(store.path)).mode & 0o777).toBe(0o600);
      await store.remove("github");
      expect(await store.load()).toEqual({ gemini: "test-gemini-key" });
      expect(await readFile(store.path, "utf8")).not.toContain(
        "test-github-key",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("refreshes an expired access token and retains the refresh token", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ access_token: "new-test-access", expires_in: 3600 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const account = await refreshAccount("google", {
      accessToken: "old",
      refreshToken: "refresh-test-value",
      expiresAt: 0,
      clientId: "test-client",
    });
    expect(account.accessToken).toBe("new-test-access");
    expect(account.refreshToken).toBe("refresh-test-value");
    expect(fetchMock).toHaveBeenCalledOnce();
  });
  it("polls GitHub device authorization until approved", async () => {
    vi.stubEnv("RUNE_GITHUB_CLIENT_ID", "test-client");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          device_code: "test-device",
          user_code: "ABCD-EFGH",
          verification_uri: "https://github.com/login/device",
          expires_in: 10,
          interval: 0.001,
        }),
      )
      .mockResolvedValueOnce(Response.json({ error: "authorization_pending" }))
      .mockResolvedValueOnce(
        Response.json({ access_token: "test-github-token" }),
      )
      .mockResolvedValueOnce(Response.json({ login: "test-user" }));
    vi.stubGlobal("fetch", fetchMock);
    const notify = vi.fn();
    const account = await githubLogin(
      { ...io, notify },
      AbortSignal.timeout(5000),
    );
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("ABCD-EFGH"));
    expect(account.email).toBe("test-user");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
  it("handles the Google loopback callback and exchanges the verified code", async () => {
    vi.stubEnv("RUNE_GOOGLE_CLIENT_ID", "test-client");
    vi.stubEnv("RUNE_GOOGLE_CLOUD_PROJECT", "test-project");
    const nativeFetch = globalThis.fetch;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("oauth2.googleapis.com/token")) {
        const form = init?.body as URLSearchParams;
        expect(form.get("code")).toBe("test-code");
        expect(form.get("code_verifier")).toBeTruthy();
        return Response.json({
          access_token: "test-google-token",
          refresh_token: "test-google-refresh",
          expires_in: 3600,
        });
      }
      return Response.json({ email: "test@example.com" });
    });
    vi.stubGlobal("fetch", fetchMock);
    const account = await googleLogin(
      io,
      AbortSignal.timeout(5000),
      async (url) => {
        const authorization = new URL(url);
        expect(authorization.searchParams.get("code_challenge_method")).toBe(
          "S256",
        );
        const callback = new URL(
          authorization.searchParams.get("redirect_uri")!,
        );
        expect(callback.hostname).toBe("127.0.0.1");
        callback.searchParams.set("code", "test-code");
        callback.searchParams.set(
          "state",
          authorization.searchParams.get("state")!,
        );
        const response = await nativeFetch(callback);
        expect(response.status).toBe(200);
      },
    );
    expect(account.email).toBe("test@example.com");
    expect(account.project).toBe("test-project");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it("rejects mismatched OAuth state before exchanging any code", async () => {
    vi.stubEnv("RUNE_GOOGLE_CLIENT_ID", "test-client");
    const nativeFetch = globalThis.fetch;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      googleLogin(io, AbortSignal.timeout(5000), async (url) => {
        const callback = new URL(
          new URL(url).searchParams.get("redirect_uri")!,
        );
        callback.searchParams.set("code", "test-code");
        callback.searchParams.set("state", "wrong");
        expect((await nativeFetch(callback)).status).toBe(400);
      }),
    ).rejects.toThrow("callback rejected");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("redacts credentials split across streamed tokens", () => {
    registerSecret("secret-split-test-key");
    let output = "";
    const stream = redactedStream((text) => {
      output += text;
    });
    stream.push("Hello secret-spl");
    stream.push("it-test-key!");
    stream.finish();
    expect(output).toBe("Hello [REDACTED]!");
  });
});
