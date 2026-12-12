import type {
  GranolaCheckResult,
  GranolaStatus,
} from "../../../../shared/types.js";

export type GranolaStatusResponse = GranolaStatus;

export type GranolaCheckResponse = GranolaCheckResult;

export interface DraftManyResponse {
  drafts: { key: string; title: string; description: string }[];
}

export interface CreateItemsResponse {
  created: number;
  updated: number;
  ids: string[];
}

export interface TranscriptResponse {
  text: string;
}

export interface GranolaRunResponse {
  running: true;
}
