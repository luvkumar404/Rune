import type { Action } from "../permissions/policy.js";
import type { ToolCall, ToolResult, Usage } from "../providers/types.js";

export type TurnStatus =
  "completed" | "cancelled" | "iteration_limit" | "output_limit" | "error";

export type AgentEvent =
  | { type: "text_delta"; text: string }
  | { type: "tool_start"; call: ToolCall }
  | { type: "tool_result"; result: ToolResult }
  | { type: "permission_request"; action: Action }
  | { type: "usage"; usage: Usage }
  | { type: "done"; status: TurnStatus };
