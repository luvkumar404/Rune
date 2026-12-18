import type { Interface } from "node:readline/promises";
import { stripVTControlCharacters } from "node:util";
import type { AgentEvent } from "../agent/events.js";
import type { Action, Approval } from "../permissions/policy.js";
import { redact } from "../utils/output.js";

export function safeText(text: string): string {
  return stripVTControlCharacters(redact(text)).replace(
    /[\x00-\x08\x0b-\x1f\x7f]/g,
    "",
  );
}

export class Terminal {
  private writingText = false;

  emit = (event: AgentEvent): void => {
    switch (event.type) {
      case "text_delta":
        process.stdout.write(safeText(event.text));
        this.writingText = true;
        break;
      case "tool_start":
        this.finishText();
        process.stderr.write(`  [${safeText(event.call.name)}]\n`);
        break;
      case "tool_result":
        if (event.result.isError)
          process.stderr.write(`  ${safeText(event.result.content)}\n`);
        else process.stderr.write("  Done\n");
        break;
      case "done":
        this.finishText();
        if (event.status !== "completed" && event.status !== "error") {
          const messages = {
            cancelled: "Turn cancelled.",
            iteration_limit: "Iteration limit reached.",
            output_limit: "Model output limit reached.",
          };
          process.stderr.write(`${messages[event.status]}\n`);
        }
    }
  };

  finishText(): void {
    if (this.writingText) process.stdout.write("\n");
    this.writingText = false;
  }
}

export async function promptApproval(
  rl: Interface,
  action: Action,
  signal: AbortSignal,
): Promise<Approval> {
  process.stderr.write(`\n${safeText(action.description)}\n`);
  if (action.diff) {
    const colored = safeText(action.diff)
      .split("\n")
      .map((line) => {
        if (!process.stderr.isTTY) return line;
        if (line.startsWith("+")) return `\x1b[32m${line}\x1b[0m`;
        if (line.startsWith("-")) return `\x1b[31m${line}\x1b[0m`;
        return line;
      });
    process.stderr.write(`${colored.join("\n")}\n`);
  }
  const answer = (
    await rl.question(
      "Approve? [y] once / [s] session / [a] always / [N] deny: ",
      { signal },
    )
  )
    .trim()
    .toLowerCase();
  if (answer === "y") return "once";
  if (answer === "s") return "session";
  if (answer === "a") return "always";
  return "deny";
}
