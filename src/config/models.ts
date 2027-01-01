export interface ModelInfo {
  contextLimit: number;
  input: number;
  output: number;
}
export const defaultModels = {
  gemini: "gemini:gemini-helium",
} as const;
export const modelCatalog: Record<string, ModelInfo> = {
  "gemini:gemini-helium": { contextLimit: 1_000_000, input: 1.5, output: 7.5 },
  "gemini:gemini-4-carbon": { contextLimit: 1_000_000, input: 4, output: 20 },
};
