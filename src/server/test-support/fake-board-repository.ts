import type { ChatRow, QueueStore, QueueState } from "../store/board-db.js";
import type { BoardRepository } from "../store/board-repository.js";

/**
 * Build the chat members of a fake repository.
 *
 * @remarks `putChat` resolves on a later tick, as the store queue does, so a caller that reads back before the write settles sees the old row.
 */
export function fakeChatTable(): Pick<
  BoardRepository,
  "listChats" | "getChat" | "putChat" | "deleteChat"
> & { rows: Map<string, ChatRow>; writes: ChatRow[] } {
  const rows = new Map<string, ChatRow>();
  const writes: ChatRow[] = [];
  return {
    rows,
    writes,
    listChats: () => [...rows.values()].map((r) => structuredClone(r)),
    getChat: (id) => {
      const row = rows.get(id);
      return row && structuredClone(row);
    },
    putChat: (row) => {
      const copy = structuredClone(row);
      writes.push(copy);
      return new Promise((resolve) =>
        setImmediate(() => {
          rows.set(copy.id, copy);
          resolve();
        }),
      );
    },
    deleteChat: (id) =>
      new Promise((resolve) =>
        setImmediate(() => {
          rows.delete(id);
          resolve();
        }),
      ),
  };
}

function fakeMessageQueue(): QueueStore {
  const rows = new Map<
    string,
    { sessionId: string; text: string; state: QueueState }
  >();
  function finishSending(sessionId: string) {
    for (const [id, row] of rows) {
      if (row.sessionId === sessionId && row.state === "sending")
        rows.delete(id);
    }
  }
  return {
    addMessage(input) {
      const existing = rows.get(input.id);
      if (existing) return existing.state;
      if (input.state === "sending") finishSending(input.sessionId);
      if (!input.system) {
        for (const [id, row] of rows) {
          if (row.sessionId === input.sessionId && row.state === "held")
            rows.delete(id);
        }
      }
      rows.set(input.id, { ...input });
      return input.state;
    },
    finishTurn(sessionId, next) {
      finishSending(sessionId);
      return next === undefined || this.claimMessage(sessionId, next);
    },
    claimMessage(sessionId, id) {
      const row = rows.get(id);
      if (row?.sessionId !== sessionId || row.state !== "waiting") return false;
      row.state = "sending";
      return true;
    },
    dropMessages(sessionId, ids, keep) {
      for (const id of ids) {
        const row = rows.get(id);
        if (row?.sessionId !== sessionId) continue;
        if (keep) row.state = "held";
        else rows.delete(id);
      }
    },
    unsentText(sessionId) {
      return (
        [...rows.values()]
          .filter(
            (row) =>
              row.sessionId === sessionId && row.state === "held" && row.text,
          )
          .map((row) => row.text)
          .join("\n\n") || null
      );
    },
    sweepQueue() {
      rows.clear();
    },
  };
}

/**
 * Build a `BoardRepository` for a unit test.
 *
 * @remarks Every repository member is a method, so an unfaked member reads as a function that throws `fakeBoardRepository: <name> is not faked` when called. Symbol keys and `then` read as undefined, so inspecting or awaiting the fake does not throw.
 */
export function fakeBoardRepository(
  overrides: Partial<BoardRepository>,
): BoardRepository {
  const queue = fakeMessageQueue();
  return new Proxy(overrides as BoardRepository, {
    get(target, prop) {
      if (prop in target || typeof prop === "symbol" || prop === "then") {
        return Reflect.get(target, prop) as unknown;
      }
      if (prop === "messageQueue") return () => queue;
      return () => {
        throw new Error(`fakeBoardRepository: ${prop} is not faked`);
      };
    },
  });
}
