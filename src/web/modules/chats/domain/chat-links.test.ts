import assert from "node:assert/strict";
import { test } from "node:test";
import { SESSION_INPUT_MAX } from "../../../../shared/orchestrator-limits.js";
import { chatLinkLabel, ticketPrefill } from "./chat-links.js";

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
