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
  if (!result.success)
    throw new Error("Authentication failed or permission was declined");
  return result.data;
}
