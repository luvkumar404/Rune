import type { z } from "zod";
import type { Action, Decision } from "../permissions/policy.js";
import type { Sandbox } from "../permissions/sandbox.js";
import type { Todo } from "./todo.js";

export interface ToolContext {
  sandbox: Sandbox;
  filesRead: Map<string, string>;
  signal: AbortSignal;
  todos?: Todo[];
  onTodos?: (todos: Todo[]) => void;
}

export interface PreparedTool {
  action: Action;
  execute: () => Promise<string>;
}

export interface ToolDef {
  name: string;
  description: string;
  schema?: z.ZodType;
  jsonSchema?: Record<string, unknown>;
  prepare(input: unknown, context: ToolContext): Promise<PreparedTool>;
}

export function defineTool<T extends z.ZodType>(definition: {
  name: string;
  description: string;
  schema: T;
  permission: Decision;
  prepare(
    input: z.infer<T>,
    context: ToolContext,
  ): Promise<
    Omit<PreparedTool, "action"> & {
      action: Omit<Action, "tool" | "defaultPermission">;
    }
  >;
}): ToolDef {
  return {
    name: definition.name,
    description: definition.description,
    schema: definition.schema,
    async prepare(input, context) {
      const prepared = await definition.prepare(
        definition.schema.parse(input),
        context,
      );
      return {
        execute: prepared.execute,
        action: {
          ...prepared.action,
          tool: definition.name,
          defaultPermission: definition.permission,
        },
      };
    },
  };
}
