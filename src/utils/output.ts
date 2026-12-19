export const OUTPUT_LIMIT = 16_000;

export function truncate(text: string, limit = OUTPUT_LIMIT): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n[Output truncated; ${text.length - limit} additional characters omitted]`;
}

const secrets = new Set<string>();
export function registerSecret(secret: string | undefined): void {
  if (secret) secrets.add(secret);
}
function knownSecrets(): string[] {
  return [
    ...secrets,
    ...[
      process.env.ANTHROPIC_API_KEY,
      process.env.GEMINI_API_KEY,
      process.env.RUNE_GOOGLE_CLIENT_SECRET,
      process.env.RUNE_GITHUB_CLIENT_SECRET,
      process.env.MYCLI_GOOGLE_CLIENT_SECRET,
      process.env.MYCLI_GITHUB_CLIENT_SECRET,
    ].filter((key): key is string => Boolean(key)),
  ];
}
export function redact(text: string): string {
  for (const key of knownSecrets()) {
    if (key) text = text.replaceAll(key, "[REDACTED]");
  }
  return text;
}

// Keep only a trailing partial match while streaming, so split credentials never reach the UI.
export function redactedStream(write: (text: string) => void) {
  let pending = "";
  return {
    push(delta: string) {
      pending = redact(pending + delta);
      let retained = 0;
      for (const secret of knownSecrets()) {
        for (
          let length = Math.min(secret.length - 1, pending.length);
          length > retained;
          length--
        ) {
          if (pending.endsWith(secret.slice(0, length))) {
            retained = length;
            break;
          }
        }
      }
      const boundary = pending.length - retained;
      if (boundary) write(pending.slice(0, boundary));
      pending = pending.slice(boundary);
    },
    finish() {
      if (pending) write(pending.length >= 8 ? "[REDACTED]" : pending);
      pending = "";
    },
  };
}

export function errorMessage(error: unknown): string {
  return redact(error instanceof Error ? error.message : String(error));
}

export function redactValue<T>(value: T): T {
  if (typeof value === "string") return redact(value) as T;
  if (Array.isArray(value)) return value.map(redactValue) as T;
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        redact(key),
        redactValue(child),
      ]),
    ) as T;
  return value;
}
