import { maskEmail } from "../../../shared/account-name.js";
import type { CodexAccount, CodexUsageWindow } from "../../../shared/types.js";
import { codexProbe, lookupProvider, providerIds } from "../providers/index.js";
import type { ProviderModelsResponse, ProviderResponse } from "./dto/index.js";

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

export function listProviderModels(): Promise<ProviderModelsResponse[]> {
  return Promise.all(
    Array.from(providerIds(), async (id): Promise<ProviderModelsResponse> => {
      const provider = lookupProvider(id);
      const { label } = provider;
      try {
        const { state } = await provider.detect();
        const models = (await provider.models()).map(
          ({ value, label, efforts, defaultEffort }) => ({
            value,
            label,
            efforts,
            ...(defaultEffort === undefined ? {} : { defaultEffort }),
          }),
        );
        return { id, label, state, models };
      } catch {
        return { id, label, state: "error", models: [] };
      }
    }),
  );
}

function publicWindow(window?: CodexUsageWindow) {
  if (!window) return undefined;
  const { usedPercent, resetsAt, windowDurationMins } = window;
  return { usedPercent, resetsAt, windowDurationMins };
}

export async function readCodexAccount(force: boolean): Promise<CodexAccount> {
  const { status, identity, usage } = await codexProbe.snapshot(force);
  const { state, version, failure } = status;
  const result: CodexAccount = { state, version, failureKind: failure?.kind };
  if (state !== "ready") return result;
  if (identity?.email) {
    const { email } = identity;
    result.maskedEmail = /^[^@]{0,2}\*{3}@[^@]+$/.test(email)
      ? email
      : maskEmail(email);
  }
  if (identity?.subscriptionType) result.plan = identity.subscriptionType;
  if (usage)
    result.usage = {
      weekly: publicWindow(usage.weekly),
      session: publicWindow(usage.session),
      atLimit: usage.atLimit,
    };
  return result;
}
