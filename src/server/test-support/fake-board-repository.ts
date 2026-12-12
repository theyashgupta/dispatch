import type { ChatRow } from "../store/board-db.js";
import type { BoardRepository } from "../store/board-repository.js";

/**
 * Build the chat members of a fake repository over a map, with the rows that each write put.
 *
 * @remarks `putChat` resolves on a later tick, as the store queue does, so a caller that reads back
 * before the write settles sees the old row.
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

/**
 * Build a `BoardRepository` for a unit test from the members the test fakes.
 *
 * @remarks
 * Every repository member is a method, so an unfaked member reads as a function that throws
 * `fakeBoardRepository: <name> is not faked` when called. Symbol keys and `then` read as
 * undefined, so inspecting or awaiting the fake does not throw.
 */
export function fakeBoardRepository(
  overrides: Partial<BoardRepository>,
): BoardRepository {
  return new Proxy(overrides as BoardRepository, {
    get(target, prop) {
      if (prop in target || typeof prop === "symbol" || prop === "then") {
        return Reflect.get(target, prop) as unknown;
      }
      return () => {
        throw new Error(`fakeBoardRepository: ${prop} is not faked`);
      };
    },
  });
}
