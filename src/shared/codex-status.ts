export type CodexState = "ready" | "not-installed" | "not-signed-in" | "error";

export interface CodexAccount {
  type: string;
  maskedEmail: string | null;
  plan: string | null;
  workspace: string | null;
}

export interface CodexModel {
  id: string;
  label: string;
  efforts: string[];
  defaultEffort: string;
  isDefault: boolean;
}

export interface CodexStatus {
  state: CodexState;
  version: string | null;
  account: CodexAccount | null;
  models: CodexModel[];
  checkedAt: string;
}
