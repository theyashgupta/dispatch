import assert from "node:assert/strict";
import { test } from "node:test";
import { SESSION_INPUT_MAX } from "../../../../shared/orchestrator-limits.js";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import {
  chatHeaderLinks,
  chatLinkLabel,
  ticketPrefill,
} from "./chat-links.js";

test("a link names its kind and the card title", () => {
  assert.equal(
    chatLinkLabel({ kind: "from", title: "Fix the sync" }),
    "From ticket Fix the sync",
  );
  assert.equal(
    chatLinkLabel({ kind: "ticket", title: "Add a retry" }),
    "Ticket Add a retry",
  );
});

test("the prefill is the title, a blank line and the description", () => {
  assert.equal(
    ticketPrefill({ title: "Fix the sync", description: "It fails.\n" }),
    "Fix the sync\n\nIt fails.",
  );
});

test("a card that is both the source and a ticket gives two header links with their own keys", () => {
  const links = chatHeaderLinks([
    { cardId: "c1", board: DEFAULT_BOARD_KEY, title: "Fix", kind: "from" },
    { cardId: "c1", board: DEFAULT_BOARD_KEY, title: "Fix", kind: "ticket" },
  ]);
  assert.deepEqual(links, [
    { key: "from:c1", cardId: "c1", label: "From ticket Fix" },
    { key: "ticket:c1", cardId: "c1", label: "Ticket Fix" },
  ]);
});

test("a long description is cut so the prefill fits the chat input", () => {
  const title = "T".repeat(300);
  const text = ticketPrefill({ title, description: "d".repeat(20_000) });
  assert.equal(text.length, SESSION_INPUT_MAX);
  assert.ok(text.startsWith(`${title}\n\nd`));
});

test("a ticket with no description gives the title alone", () => {
  assert.equal(
    ticketPrefill({ title: "Fix the sync", description: null }),
    "Fix the sync",
  );
  assert.equal(
    ticketPrefill({ title: "Fix the sync", description: "  " }),
    "Fix the sync",
  );
});
