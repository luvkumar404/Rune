export const OUTPUT_LIMIT = 16_000;

export function truncate(text: string, limit = OUTPUT_LIMIT): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n[Output truncated; ${text.length - limit} additional characters omitted]`;
}

export function redact(text: string): string {
  for (const key of [
    process.env.ANTHROPIC_API_KEY,
    process.env.GEMINI_API_KEY,
  ]) {
    if (key) text = text.replaceAll(key, "[REDACTED]");
  }
  return text;
}

export function errorMessage(error: unknown): string {
  return redact(error instanceof Error ? error.message : String(error));
}
