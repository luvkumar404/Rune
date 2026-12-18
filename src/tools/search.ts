import { z } from "zod";
import { defineTool } from "./types.js";
import { runProcess } from "./process.js";

export const globTool = defineTool({
  name: "glob",
  description: "Find files by ripgrep glob pattern, respecting ignore files.",
  schema: z.object({
    pattern: z.string().min(1),
    path: z.string().min(1).default("."),
  }),
  permission: "allow",
  async prepare({ path, pattern }, context) {
    const directory = await context.sandbox.resolve(path);
    return {
      action: {
        scope: context.sandbox.display(directory),
        description: `Find ${pattern} in ${context.sandbox.display(directory)}`,
      },
      async execute() {
        const result = await runProcess({
          executable: "rg",
          args: ["--no-config", "--files", `--glob=${pattern}`, "--", "."],
          cwd: directory,
          timeoutMs: 15_000,
          signal: context.signal,
        });
        if (result.timedOut) throw new Error("Search timed out");
        if (result.code !== 0 && result.code !== 1)
          throw new Error(result.output || "ripgrep failed");
        return result.output || "(no matches)";
      },
    };
  },
});

export const grepTool = defineTool({
  name: "grep",
  description:
    "Search file contents with a ripgrep regular expression, optionally restricting the file glob.",
  schema: z.object({
    pattern: z.string().min(1),
    path: z.string().min(1).default("."),
    glob: z.string().optional(),
  }),
  permission: "allow",
  async prepare({ pattern, path, glob }, context) {
    const directory = await context.sandbox.resolve(path);
    return {
      action: {
        scope: context.sandbox.display(directory),
        description: `Search for ${pattern} in ${context.sandbox.display(directory)}`,
      },
      async execute() {
        const args = [
          "--no-config",
          "--line-number",
          "--with-filename",
          "--color=never",
        ];
        if (glob) args.push(`--glob=${glob}`);
        args.push("--", pattern, ".");
        const result = await runProcess({
          executable: "rg",
          args,
          cwd: directory,
          timeoutMs: 15_000,
          signal: context.signal,
        });
        if (result.timedOut) throw new Error("Search timed out");
        if (result.code !== 0 && result.code !== 1)
          throw new Error(result.output || "ripgrep failed");
        return result.output || "(no matches)";
      },
    };
  },
});
