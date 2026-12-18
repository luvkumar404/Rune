import { AnthropicProvider } from "./anthropic.js";
import type { Provider } from "./types.js";

export function createProvider(selection: string, maxTokens: number): Provider {
  const [provider, ...modelParts] = selection.split(":");
  const model = modelParts.join(":");
  if (provider !== "anthropic" || !model) {
    throw new Error("Choose a model as anthropic:<model-id>.");
  }
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key)
    throw new Error("Set ANTHROPIC_API_KEY in your environment to use Claude.");
  return new AnthropicProvider(model, key, maxTokens);
}
