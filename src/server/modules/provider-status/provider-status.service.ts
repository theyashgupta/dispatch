import { lookupProvider, providerIds } from "../providers/index.js";
import type { ProviderResponse } from "./dto/index.js";

export function listProviders(): Promise<ProviderResponse[]> {
  return Promise.all(
    Array.from(providerIds(), async (id): Promise<ProviderResponse> => {
      const provider = lookupProvider(id);
      const { label } = provider;
      try {
        const { state, version, tested } = await provider.detect();
        return { id, label, state, version, tested };
      } catch {
        return { id, label, state: "error", version: null, tested: false };
      }
    }),
  );
}
