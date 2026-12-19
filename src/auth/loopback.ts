import { createServer } from "node:http";
import { createPkce, verifyState } from "./pkce.js";
import { postForm, parseToken } from "./http.js";
import type { Account } from "./token-store.js";
import { registerSecret } from "../utils/output.js";
import { runeEnv } from "../config/paths.js";

export interface LoginIO {
  ask(
    prompt: string,
    secret?: boolean,
    choices?: readonly string[],
  ): Promise<string>;
  notify(text: string): void;
}

export async function googleLogin(
  io: LoginIO,
  signal: AbortSignal,
  openBrowser: (url: string) => Promise<void>,
): Promise<Account> {
  const clientId = runeEnv("GOOGLE_CLIENT_ID");
  const clientSecret = runeEnv("GOOGLE_CLIENT_SECRET");
  const project = runeEnv("GOOGLE_CLOUD_PROJECT");
  if (!clientId)
    throw new Error(
      "Set RUNE_GOOGLE_CLIENT_ID to a Google Desktop OAuth client ID. See README for setup.",
    );
  registerSecret(clientSecret);
  const pkce = createPkce();
  registerSecret(pkce.verifier);
  let finish!: (code: string) => void;
  let fail!: (error: Error) => void;
  const callback = new Promise<string>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  // The callback may arrive while the browser-opening operation is still pending.
  void callback.catch(() => {});
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const code = url.searchParams.get("code");
    const verifiedCallback =
      request.method === "GET" &&
      url.pathname === "/callback" &&
      verifyState(pkce.state, url.searchParams.get("state"));
    const valid = verifiedCallback && code && !url.searchParams.has("error");
    response.writeHead(valid ? 200 : 400, {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      connection: "close",
    });
    response.end(
      valid
        ? "Sign-in complete. Return to your terminal."
        : "Sign-in rejected. Return to your terminal.",
    );
    server.close();
    if (valid) {
      registerSecret(code);
      finish(code);
    } else if (
      verifiedCallback &&
      url.searchParams.get("error") === "access_denied"
    ) {
      fail(
        new Error("Google sign-in was cancelled or permission was declined."),
      );
    } else
      fail(new Error("OAuth callback rejected (invalid state, code, or path)"));
  });
  const abort = () => {
    server.close();
    fail(new Error("Sign-in cancelled or timed out"));
  };
  const timeout = setTimeout(abort, 5 * 60_000);
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("OAuth callback server could not start");
    const redirectUri = `http://127.0.0.1:${address.port}/callback`;
    const authorization = new URL(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    const scope = ["openid", "email", "profile"];
    if (project)
      scope.push(
        "https://www.googleapis.com/auth/cloud-platform",
        "https://www.googleapis.com/auth/generative-language.retriever",
      );
    authorization.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: scope.join(" "),
      state: pkce.state,
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent",
    }).toString();
    io.notify(
      "Open this authorization URL in your browser:\n" + authorization.href,
    );
    await openBrowser(authorization.href).catch(() => {
      io.notify(
        "The browser could not be opened automatically. Open the authorization URL manually.",
      );
    });
    const code = await callback;
    const result = parseToken(
      await postForm(
        "https://oauth2.googleapis.com/token",
        {
          code,
          client_id: clientId,
          ...(clientSecret ? { client_secret: clientSecret } : {}),
          redirect_uri: redirectUri,
          code_verifier: pkce.verifier,
          grant_type: "authorization_code",
        },
        signal,
      ),
    );
    const profile = await fetch(
      "https://openidconnect.googleapis.com/v1/userinfo",
      {
        headers: { authorization: `Bearer ${result.access_token}` },
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        redirect: "error",
      },
    );
    if (!profile.ok) throw new Error("Google identity verification failed");
    const user = (await profile.json()) as { email?: string };
    if (project) {
      const models = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
        {
          headers: {
            authorization: `Bearer ${result.access_token}`,
            "x-goog-user-project": project,
          },
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
          redirect: "error",
        },
      );
      if (!models.ok)
        throw new Error(
          `Google identity verified, but Gemini OAuth project access failed (${models.status}). Check API enablement and project permissions.`,
        );
      await models.body?.cancel();
    }
    return {
      accessToken: result.access_token,
      refreshToken: result.refresh_token,
      expiresAt: result.expires_in
        ? Date.now() + result.expires_in * 1000
        : undefined,
      clientId,
      clientSecret,
      project,
      email: user.email,
    };
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
    server.close();
    server.closeAllConnections();
  }
}
