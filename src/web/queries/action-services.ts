import {
  startAgentFor,
  type ActionApi,
  type ActionServices,
} from "../../shared/item-actions.js";
import type { BoardKey } from "../../shared/types.js";
import type { StartRequest } from "../../shared/start-request.js";
import { isWebUrl } from "../../shared/web-url.js";
import { moveCard, setCardInboxDismissed } from "./cards-api.js";
import { promoteItem, setItemState, snoozeItem } from "./item-actions-api.js";
import { pollSource } from "./source-poll-api.js";

export function actionApi(board: BoardKey): ActionApi {
  return {
    promoteItem: (id, context) => promoteItem(board, id, context),
    setItemState,
    snoozeItem,
    moveCard,
    setCardInboxDismissed,
    pollSource,
  };
}

/**
 * Build the services an item action runs with.
 *
 * @remarks One builder serves the Inbox and Calendar pages, so every page runs an action with the same calls and copy.
 */
export function actionServices(deps: {
  board: BoardKey;
  writeClipboard: ActionServices["copyText"];
  showUndo: (label: string, undo: () => Promise<void>) => void;
  notice: (text: string) => void;
  openStart: (request: StartRequest) => void;
  askAbout: (question: string) => void;
}): ActionServices {
  const api = actionApi(deps.board);
  return {
    api,
    showUndo: deps.showUndo,
    notice: deps.notice,
    openUrl: (url) => {
      if (isWebUrl(url)) window.open(url, "_blank", "noopener,noreferrer");
    },
    copyText: deps.writeClipboard,
    startAgent: (target, extraDirection) =>
      startAgentFor(
        { ...api, openStart: deps.openStart, notice: deps.notice },
        target,
        extraDirection,
      ),
    askAbout: deps.askAbout,
    openStart: deps.openStart,
  };
}
