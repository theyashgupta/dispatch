import { COLUMNS, type Column } from "./types.js";

export const ITEM_TITLE_MAX = 300;
export const BOARD_NAME_MAX = 100;
export const ITEM_DESCRIPTION_MAX = 20000;
export const TEAM_KEY_RE = /^[A-Z][A-Z0-9]{0,9}$/;
export const CARD_ID_MAX = 200;
export const BLOCKED_BY_MAX = 50;
export const MOVABLE_COLUMNS: readonly Column[] = [...COLUMNS, "inbox"];
export const SESSION_INPUT_MAX = 20000;
export const STALE_MINUTES = 15;
export const FROZEN_RELAUNCH_MINUTES = 15;
