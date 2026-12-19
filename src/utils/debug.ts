import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { AgentEvent } from "../agent/events.js";
import { redact } from "./output.js";
import { mycliHome } from "../config/paths.js";

export class DebugLog {
  private pending = Promise.resolve();
  constructor(
    private readonly enabled: boolean,
    private readonly directory = mycliHome(),
  ) {}
  event(event: AgentEvent) {
    // No prompts, arguments, tool outputs, identities, or provider response bodies in debug logs.
    if (
      event.type === "text_delta" ||
      event.type === "todo" ||
      event.type === "notice"
    )
      return;
    let detail = "";
    if (event.type === "tool_start") detail = event.call.name;
    if (event.type === "tool_result")
      detail = event.result.isError ? "error" : "success";
    if (event.type === "done") detail = event.status;
    if (event.type === "permission_request") detail = event.action.tool;
    if (event.type === "usage") detail = JSON.stringify(event.usage);
    this.write(`${event.type} ${detail}`);
  }
  write(message: string) {
    if (!this.enabled) return;
    this.pending = this.pending
      .then(async () => {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        await appendFile(
          join(this.directory, "debug.log"),
          `${new Date().toISOString()} ${redact(message).replace(/[\r\n]/g, " ")}\n`,
          { mode: 0o600 },
        );
      })
      .catch(() => {});
  }
  async close() {
    await this.pending;
  }
}
