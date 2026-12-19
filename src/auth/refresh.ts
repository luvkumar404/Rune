import { parseToken, postForm } from "./http.js";
import type { Account } from "./token-store.js";

export async function refreshAccount(
  provider: "google" | "github",
  account: Account,
  signal?: AbortSignal,
): Promise<Account> {
  if (
    account.expiresAt === undefined ||
    account.expiresAt > Date.now() + 60_000
  )
    return account;
  if (!account.refreshToken)
    throw new Error(`${provider} credentials expired. Run mycli login again.`);
  const token = parseToken(
    await postForm(
      provider === "google"
        ? "https://oauth2.googleapis.com/token"
        : "https://github.com/login/oauth/access_token",
      {
        client_id: account.clientId,
        ...(account.clientSecret
          ? { client_secret: account.clientSecret }
          : {}),
        grant_type: "refresh_token",
        refresh_token: account.refreshToken,
      },
      signal,
    ),
  );
  return {
    ...account,
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? account.refreshToken,
    expiresAt: token.expires_in
      ? Date.now() + token.expires_in * 1000
      : undefined,
  };
}
