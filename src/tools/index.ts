import { z } from "zod";
import type { ToolSchema } from "../providers/types.js";
import { bashTool } from "./bash.js";
import {
  editFileTool,
  listDirTool,
  readFileTool,
  writeFileTool,
} from "./files.js";
import { globTool, grepTool } from "./search.js";
import type { ToolDef } from "./types.js";

export const tools: ToolDef[] = [
  readFileTool,
  listDirTool,
  globTool,
  grepTool,
  editFileTool,
  writeFileTool,
  bashTool,
];

export function toolSchemas(definitions: readonly ToolDef[]): ToolSchema[] {
  return definitions.map((tool) => {
    const schema = z.toJSONSchema(tool.schema, {
      target: "draft-7",
      io: "input",
    });
    delete schema.$schema;
    return { name: tool.name, description: tool.description, schema };
  });
}
