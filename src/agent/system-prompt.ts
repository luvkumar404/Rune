import { readFile } from "node:fs/promises";
import type { Sandbox } from "../permissions/sandbox.js";
import { redact } from "../utils/output.js";

export async function systemPrompt(sandbox: Sandbox): Promise<string> {
  let instructions = "";
  let instructionFile = "RUNE.md";
  for (const name of ["RUNE.md", "MYCLI.md"]) {
    try {
      instructions = await readFile(await sandbox.resolve(name), "utf8");
      instructionFile = name;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return [
    "You are rune, a terminal coding assistant. Complete the user’s coding tasks using the available tools.",
    "Inspect the project before editing. Read existing files before modifying them. Make precise changes, verify your work, and report results honestly.",
    "Respect the project boundary and permission decisions. If an operation is denied, do not try to accomplish it through another tool or command.",
    "Use shell commands only for the user’s task and keep their effects scoped to the project. Avoid accessing credentials or secrets.",
    `Project directory: ${sandbox.root}`,
    `Platform: ${process.platform}; shell commands use the native shell.`,
    instructions &&
      `Project instructions (${instructionFile}):\n${redact(instructions)}`,
  ]
    .filter(Boolean)
    .join("\n");
}
