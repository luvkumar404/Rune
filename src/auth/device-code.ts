import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { postForm, parseToken } from "./http.js";
import type { LoginIO } from "./loopback.js";
import type { Account } from "./token-store.js";
import { runeEnv } from "../config/paths.js";

const deviceSchema = z.object({
  device_code: z.string(),
  user_code: z.string(),
  verification_uri: z.string().url(),
  expires_in: z.number().positive(),
  interval: z.number().positive().default(5),
});

export async function githubLogin(
  io: LoginIO,
  signal: AbortSignal,
): Promise<Account> {
  const clientId = runeEnv("GITHUB_CLIENT_ID");
  if (!clientId)
    throw new Error(
      "Set RUNE_GITHUB_CLIENT_ID to a GitHub OAuth app client ID with device flow enabled. See README.",
    );
  const data = deviceSchema.safeParse(
    await postForm(
      "https://github.com/login/device/code",
      { client_id: clientId, scope: "read:user" },
      signal,
    ),
  );
  if (!data.success)
    throw new Error("GitHub device authorization could not start");
  const device = data.data;
  io.notify(
    `Visit ${device.verification_uri} and enter code ${device.user_code}`,
  );
  const deadline = Date.now() + device.expires_in * 1000;
  let interval = device.interval * 1000;
  while (Date.now() < deadline) {
    await delay(Math.min(interval, deadline - Date.now()), undefined, {
      signal,
    });
    if (Date.now() >= deadline) break;
    const response = await postForm(
      "https://github.com/login/oauth/access_token",
      {
        client_id: clientId,
        device_code: device.device_code,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      },
      signal,
    );
    const error = (response as { error?: string })?.error;
    if (error === "authorization_pending") continue;
    if (error === "slow_down") {
      interval += 5000;
      continue;
    }
    if (error)
      throw new Error("GitHub device authorization failed or was declined");
    const token = parseToken(response);
    const profile = await fetch("https://api.github.com/user", {
      headers: {
        authorization: `Bearer ${token.access_token}`,
        accept: "application/vnd.github+json",
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      redirect: "error",
    });
    if (!profile.ok) throw new Error("GitHub identity verification failed");
    const user = (await profile.json()) as { login?: string };
    return {
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      expiresAt: token.expires_in
        ? Date.now() + token.expires_in * 1000
        : undefined,
      clientId,
      clientSecret: runeEnv("GITHUB_CLIENT_SECRET"),
      email: user.login,
    };
  }
  throw new Error("GitHub device code expired");
}
