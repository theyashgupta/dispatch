import type { ArchivedGroupSummary } from "../../../../shared/types.js";

export interface ArchiveListResponse {
  archived: ArchivedGroupSummary[];
}

export interface ArchiveRestoreResponse {
  restored: string;
}

export interface ArchiveDeleteResponse {
  deleted: string;
}
