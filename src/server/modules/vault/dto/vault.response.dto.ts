import type { VaultKeySummary } from "../../../../shared/types.js";

export interface VaultListResponse {
  keys: VaultKeySummary[];
  envVaultAvailable: boolean;
}

export interface VaultImportResponse {
  imported: string[];
  skipped: string[];
}

export interface VaultKeyResponse {
  key: VaultKeySummary;
}

export interface VaultValueResponse {
  value: string;
}

export interface VaultDeleteResponse {
  ok: true;
}
