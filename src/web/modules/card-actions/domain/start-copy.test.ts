import assert from "node:assert/strict";
import { test } from "node:test";
import {
  groupStartFailure,
  parkedStartNotice,
  startFailure,
} from "./start-copy.js";

test("only starting another session on a parked card explains the choice", () => {
  const card = { state: "released", activeSessionId: "s" } as const;
  assert.equal(
    parkedStartNotice({ ...card, claudeSessionId: "saved" }, true),
    "This starts another session. To continue the parked one, close this and choose Resume session.",
  );
  assert.equal(
    parkedStartNotice(card, true),
    "This starts another session. The parked one has no saved conversation.",
  );
  assert.equal(parkedStartNotice({ ...card, state: "idle" }, true), undefined);
  assert.equal(parkedStartNotice(card, false), undefined);
});

const members = [
  { id: "a", identifier: "G-4" },
  { id: "b", identifier: "G-5" },
  { id: "c", identifier: "G-6" },
];

test("a config refusal keeps the config variant and the server text as a sentence", () => {
  assert.deepEqual(startFailure({ error: "repo gone", variant: "config" }), {
    variant: "config",
    text: "Repo gone.",
  });
});

test("a playbook refusal keeps the playbook variant for its own copy", () => {
  assert.deepEqual(startFailure({ error: "x", variant: "playbook" }), {
    variant: "playbook",
    text: "X.",
  });
});

test("a plain 400 shows the server text as a sentence with no variant", () => {
  assert.deepEqual(startFailure({ error: "stub validation error" }), {
    variant: null,
    text: "Stub validation error.",
  });
});

test("an unknown variant shows the server text as a sentence with no variant", () => {
  assert.deepEqual(startFailure({ error: "x", variant: "other" }), {
    variant: null,
    text: "X.",
  });
});

test("a single ineligible member reads as it", () => {
  assert.deepEqual(
    groupStartFailure(
      { error: "x", variant: "ineligible", ineligibleIds: ["a"] },
      members,
    ),
    {
      variant: "ineligible",
      text: "No longer eligible: G-4. Remove it and try again.",
    },
  );
});

test("two ineligible members read as them", () => {
  assert.equal(
    groupStartFailure(
      { error: "x", variant: "ineligible", ineligibleIds: ["a", "b"] },
      members,
    ).text,
    "No longer eligible: G-4, G-5. Remove them and try again.",
  );
});

test("an ineligible refusal with no matching member shows the server text", () => {
  assert.equal(
    groupStartFailure(
      {
        error: "some selected cards are no longer eligible",
        variant: "ineligible",
        ineligibleIds: [],
      },
      members,
    ).text,
    "some selected cards are no longer eligible",
  );
  assert.equal(
    groupStartFailure(
      { error: "server text", variant: "ineligible", ineligibleIds: ["zzz"] },
      members,
    ).text,
    "server text",
  );
});

test("a group refusal that is not ineligible maps like a card refusal", () => {
  assert.deepEqual(
    groupStartFailure({ error: "x", variant: "config" }, members),
    { variant: "config", text: "X." },
  );
});

test("a memory refusal reads as the start memory sentence with no variant", () => {
  assert.deepEqual(
    startFailure({
      error: "free memory 812 MB is below the 1024 MB floor",
      variant: "memory",
    }),
    {
      variant: null,
      text: "Not enough memory to start: free memory 812 MB is below the 1024 MB floor. Try again after a loop finishes.",
    },
  );
});

test("a group memory refusal reads as the group memory sentence with no variant", () => {
  assert.deepEqual(
    groupStartFailure({ error: "swap is full", variant: "memory" }, members),
    {
      variant: null,
      text: "Not enough memory to start the group: swap is full. Try again after a loop finishes.",
    },
  );
});

test("a coded refusal with no own copy never shows the raw code", () => {
  const refusal = { error: "account-signed-out", variant: "account" };
  const generic = {
    variant: null,
    text: "Can't start this card. Try again.",
  };
  assert.deepEqual(startFailure(refusal), generic);
  assert.deepEqual(groupStartFailure(refusal, members), generic);
  assert.deepEqual(
    groupStartFailure({ error: "board-busy" }, members),
    generic,
  );
});

test("a paused card refusal reads as the paused sentence", () => {
  assert.deepEqual(startFailure({ error: "card-paused" }), {
    variant: null,
    text: "Can't start: this loop is paused. Resume the loop first.",
  });
});
