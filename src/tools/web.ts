import { z } from "zod";
import { defineTool } from "./types.js";
import { truncate } from "../utils/output.js";

export const webFetchTool = defineTool({
  name: "web_fetch",
  description:
    "Fetch an HTTP or HTTPS URL as readable text. Requires permission.",
  schema: z.object({ url: z.string().url() }),
  permission: "ask",
  async prepare({ url }, context) {
    const target = new URL(url);
    if (
      !["http:", "https:"].includes(target.protocol) ||
      target.username ||
      target.password
    )
      throw new Error("Use an HTTP(S) URL without embedded credentials");
    return {
      action: { scope: target.href, description: `Fetch ${target.href}` },
      async execute() {
        const response = await fetch(target, {
          signal: AbortSignal.any([
            context.signal,
            AbortSignal.timeout(30_000),
          ]),
          redirect: "manual",
          headers: {
            accept: "text/plain, text/html, application/json, text/*",
          },
        });
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel();
          return `HTTP ${response.status}. Redirect to ${response.headers.get("location") ?? "(unknown)"}. Request the destination separately.`;
        }
        if (!response.ok || !response.body)
          throw new Error(`HTTP ${response.status}`);
        const type = response.headers.get("content-type") ?? "";
        if (
          type &&
          !/^(text\/|application\/(json|xml|xhtml\+xml))/i.test(type)
        ) {
          await response.body.cancel();
          throw new Error("Unsupported response content type");
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let text = "";
        let bytes = 0;
        let truncated = false;
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            const available = 128_000 - bytes;
            text += decoder.decode(value.subarray(0, available), {
              stream: true,
            });
            bytes += value.length;
            if (bytes >= 128_000) {
              truncated = true;
              break;
            }
          }
          text += decoder.decode();
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        if (type.includes("html"))
          text = text
            .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
            .replace(/<\/(p|div|li|h[1-6]|tr)>|<br\s*\/?>/gi, "\n")
            .replace(/<[^>]*>/g, "")
            .replaceAll("&amp;", "&")
            .replaceAll("&lt;", "<")
            .replaceAll("&gt;", ">")
            .replaceAll("&nbsp;", " ");
        return truncate(
          text.trim() + (truncated ? "\n[Response truncated]" : ""),
        );
      },
    };
  },
});
