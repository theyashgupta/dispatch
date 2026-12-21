import type { Column } from "./types.js";

export interface CardSearchResult {
  id: string;
  identifier: string;
  title: string;
  column: Column;
}

export const SEARCH_RESULT_LIMIT = 20;

export const SEARCH_QUERY_MIN = 2;

export const SEARCH_QUERY_MAX = 100;
