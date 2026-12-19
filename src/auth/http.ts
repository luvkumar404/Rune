import { z } from "zod";
import { registerSecret } from "../utils/output.js";

export const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().optional(),
  expires_in: z.number().positive().optional(),
});
export type OAuthToken = z.infer<typeof tokenSchema>;

export async function postForm(
  url: string,
  form: Record<string, string>,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    body: new URLSearchParams(form),
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
    },
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(30_000)])
      : AbortSignal.timeout(30_000),
    redirect: "error",
  });
  const data: unknown = await response.json();
  // Register secrets before validation or further processing.
  if (typeof data === "object" && data !== null) {
    for (const field of [
      "access_token",
      "refresh_token",
      "device_code",
      "id_token",
    ]) {
      const value = (data as Record<string, unknown>)[field];
      if (typeof value === "string") registerSecret(value);
    }
  }
  if (
    !response.ok &&
    !(typeof data === "object" && data !== null && "error" in data)
  )
    throw new Error(`Authentication request failed (${response.status})`);
  return data;
}

export function parseToken(data: unknown): OAuthToken {
  const result = tokenSchema.safeParse(data);
  if (!result.success) {
    const errors: Record<string, string> = {
      invalid_client:
        "OAuth client authentication failed. Check the configured client ID and secret.",
      unauthorized_client:
        "This OAuth client is not authorized for the selected sign-in flow.",
      invalid_grant:
        "The authorization code or refresh token is invalid or expired. Sign in again.",
      redirect_uri_mismatch:
        "The OAuth redirect URI was rejected. Use a Google Desktop application OAuth client.",
      access_denied: "Sign-in was cancelled or permission was declined.",
      invalid_scope:
        "The OAuth client is missing permission for a requested scope.",
    };
    const code =
      typeof data === "object" && data !== null && "error" in data
        ? data.error
        : undefined;
    throw new Error(
      typeof code === "string" && Object.hasOwn(errors, code)
        ? errors[code]
        : "Authentication failed or permission was declined",
    );
  }
  return result.data;
}
