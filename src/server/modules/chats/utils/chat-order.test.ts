import test from "node:test";
import assert from "node:assert/strict";
import { chatOrder } from "./chat-order.js";

const chat = (id: string, lastMessageAt: string, pinnedAt?: string) => ({
  id,
  lastMessageAt,
  ...(pinnedAt === undefined ? {} : { pinnedAt }),
});

test("pinned chats come first, the newest pin first, then the others by newest message", () => {
  const order = chatOrder([
    chat("a", "2026-12-01"),
    chat("b", "2026-12-05"),
    chat("c", "2026-11-01", "2026-12-02"),
    chat("d", "2026-11-02", "2026-12-03"),
  ]).map((c) => c.id);
  assert.deepEqual(order, ["d", "c", "b", "a"]);
});

test("a new message on a pinned chat does not move it among the pins", () => {
  const before = [
    chat("c", "2026-11-01", "2026-12-02"),
    chat("d", "2026-11-02", "2026-12-03"),
  ];
  const after = [
    chat("c", "2026-12-12", "2026-12-02"),
    chat("d", "2026-11-02", "2026-12-03"),
  ];
  assert.deepEqual(
    chatOrder(after).map((c) => c.id),
    chatOrder(before).map((c) => c.id),
  );
});

test("equal times keep one order by id, whatever the input order", () => {
  const rows = [
    chat("b", "2026-12-01"),
    chat("a", "2026-12-01"),
    chat("d", "x", "2026-12-01"),
    chat("c", "y", "2026-12-01"),
  ];
  const once = chatOrder(rows).map((c) => c.id);
  assert.deepEqual(once, ["c", "d", "a", "b"]);
  assert.deepEqual(
    chatOrder([...rows].reverse()).map((c) => c.id),
    once,
  );
});

test("no chats is an empty list", () => {
  assert.deepEqual(chatOrder([]), []);
});
