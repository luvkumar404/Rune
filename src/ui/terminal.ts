import { stripVTControlCharacters } from "node:util";
import type { AgentEvent } from "../agent/events.js";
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
      case "notice":
        this.finishText();
        process.stderr.write(`${safeText(event.text)}\n`);
        break;
      case "todo":
        process.stderr.write(
          event.todos
            .map((todo) => `${todo.status}: ${safeText(todo.text)}`)
            .join("\n") + "\n",
        );
        break;
      case "context":
        if (event.tokens / event.limit >= 0.7)
          process.stderr.write(
            `Context estimated at ${Math.round((event.tokens / event.limit) * 100)}%\n`,
          );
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
