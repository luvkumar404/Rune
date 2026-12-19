import type { AuthManager, ModelProvider } from "../auth/manager.js";
import { modelCatalog, type ModelInfo } from "../config/models.js";
import type { Provider } from "./types.js";

export function parseModel(selection: string): {
  provider: ModelProvider;
  model: string;
} {
  const [provider, ...parts] = selection.split(":");
  const model = parts.join(":");
  if ((provider !== "anthropic" && provider !== "gemini") || !model)
    throw new Error(
      "Choose a model as anthropic:<model-id> or gemini:<model-id>.",
    );
  return { provider, model };
}

export async function createProvider(
  selection: string,
  maxTokens: number,
  auth: AuthManager,
  models: Record<string, ModelInfo> = modelCatalog,
): Promise<Provider> {
  const { provider, model } = parseModel(selection);
  const key = auth.key(provider);
  const info = models[selection];
  if (provider === "anthropic") {
    if (!key)
      throw new Error(
        "Run mycli login --provider anthropic or set ANTHROPIC_API_KEY.",
      );
    const { AnthropicProvider } = await import("./anthropic.js");
    return new AnthropicProvider(
      model,
      key,
      maxTokens,
      info,
      info?.contextLimit ?? 100_000,
    );
  }
  if (!auth.hasModel("gemini"))
    throw new Error("Run mycli login --provider gemini or set GEMINI_API_KEY.");
  const { GeminiProvider } = await import("./gemini.js");
  return new GeminiProvider(
    model,
    key ? { apiKey: key } : { getToken: (signal) => auth.googleToken(signal) },
    maxTokens,
    info,
    info?.contextLimit ?? 100_000,
  );
}
