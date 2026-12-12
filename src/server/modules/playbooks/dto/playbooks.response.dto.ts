import type { InvalidPlaybook, Playbook } from "../../../../shared/types.js";

type PlaybookItem = Playbook & { review?: string };

export interface PlaybooksListResponse {
  playbooks: PlaybookItem[];
}

export interface PlaybooksPickerResponse {
  valid: PlaybookItem[];
  invalid: InvalidPlaybook[];
  lastUsed: string | null;
}

export interface PlaybookWriteResponse {
  playbook: Playbook;
}

export interface PlaybookDeleteResponse {
  ok: true;
}

export interface PlaybookGenerateResponse {
  draft: string;
}
