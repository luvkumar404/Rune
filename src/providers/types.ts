export interface ToolCall {
  type: "tool_call";
  id: string;
  name: string;
  input: unknown;
  gemini?: { id?: string; thoughtSignature?: string };
}

export interface ToolResult {
  type: "tool_result";
  id: string;
  content: string;
  isError: boolean;
}

export interface TextBlock {
  type: "text";
  text: string;
  gemini?: { thought?: boolean; thoughtSignature?: string };
}

export type Message =
  | { role: "user"; content: (TextBlock | ToolResult)[] }
  | { role: "assistant"; content: (TextBlock | ToolCall)[] };

export interface ToolSchema {
  name: string;
  description: string;
  schema: Record<string, unknown>;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface ModelResponse {
  content: (TextBlock | ToolCall)[];
  usage: Usage;
  stopReason?: string;
}

export interface ModelRequest {
  system: string;
  messages: readonly Message[];
  tools: readonly ToolSchema[];
  signal: AbortSignal;
  onText: (delta: string) => void;
}

export interface Provider {
  readonly model: string;
  readonly pricing?: { input: number; output: number };
  readonly contextLimit?: number;
  stream(request: ModelRequest): Promise<ModelResponse>;
}
