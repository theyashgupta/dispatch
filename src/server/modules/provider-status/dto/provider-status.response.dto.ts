export type { ProviderModels as ProviderModelsResponse } from "../../../../shared/model-picker.js";
export interface ProviderResponse {
  id: string;
  label: string;
  state: "ready" | "not-installed" | "too-old" | "not-logged-in" | "error";
  version: string | null;
  tested: boolean;
}
