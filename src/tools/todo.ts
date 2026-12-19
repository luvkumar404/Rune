import { z } from "zod";
import { defineTool } from "./types.js";

export const todoSchema = z.object({
  text: z.string().min(1),
  status: z.enum(["pending", "in_progress", "completed"]),
});
export type Todo = z.infer<typeof todoSchema>;
export const todoTool = defineTool({
  name: "todo_write",
  description:
    "Replace the session task list with the current plan and progress.",
  schema: z.object({ todos: z.array(todoSchema).max(100) }),
  permission: "allow",
  async prepare({ todos }, context) {
    return {
      action: { description: "Update task list" },
      async execute() {
        if (!context.todos) throw new Error("Task list is unavailable");
        context.todos.splice(0, context.todos.length, ...todos);
        context.onTodos?.(context.todos);
        return (
          todos.map((todo) => `${todo.status}: ${todo.text}`).join("\n") ||
          "(empty task list)"
        );
      },
    };
  },
});
