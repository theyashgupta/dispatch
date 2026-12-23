import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardKey } from "../../../../shared/types.js";
import { attentionLabel, liveText, switcherItems } from "./board-switcher.js";

const LOCAL = "LOCAL" as BoardKey;
const ACME = "ACME" as BoardKey;
const OLD = "OLD" as BoardKey;

const boards = [
  { key: LOCAL, name: "Dispatch", archived: false },
  { key: OLD, name: "Old", archived: true },
  { key: ACME, name: "Acme", archived: false },
];

const loop = (groupId: string) => ({ groupId, percent: null });

test("switcherItems lists active boards in order with counts and the selected mark", () => {
  const counts = [
    {
      key: LOCAL,
      running: 0,
      archiveBlockers: 0,
      openGroups: 0,
      attention: 2,
      loops: [],
    },
    {
      key: ACME,
      running: 1,
      archiveBlockers: 1,
      openGroups: 0,
      attention: 0,
      loops: [loop("g1"), loop("g2")],
    },
  ];
  assert.deepEqual(switcherItems(boards, counts, ACME), [
    {
      key: LOCAL,
      name: "Dispatch",
      attention: 2,
      liveCards: 0,
      selected: false,
    },
    { key: ACME, name: "Acme", attention: 0, liveCards: 1, selected: true },
  ]);
});

test("switcherItems never lists an archived board, even the selected one", () => {
  assert.deepEqual(
    switcherItems(boards, undefined, OLD).map((item) => item.key),
    [LOCAL, ACME],
  );
  assert.equal(
    switcherItems(boards, undefined, OLD).some((item) => item.selected),
    false,
  );
});

test("switcherItems reads zero counts before the counts load", () => {
  const items = switcherItems(boards, undefined, LOCAL);
  assert.deepEqual(
    items.map((item) => [item.attention, item.liveCards]),
    [
      [0, 0],
      [0, 0],
    ],
  );
});

test("liveText counts cards with live sessions regardless of loop groups", () => {
  const counts = [
    {
      key: LOCAL,
      running: 3,
      archiveBlockers: 3,
      openGroups: 0,
      attention: 0,
      loops: [],
    },
    {
      key: ACME,
      running: 5,
      archiveBlockers: 5,
      openGroups: 1,
      attention: 0,
      loops: [loop("g1")],
    },
  ];
  const items = switcherItems(boards, counts, LOCAL);
  assert.deepEqual(
    items.map((item) => liveText(item.liveCards)),
    ["3 live", "5 live"],
  );
});

test("liveText stays hidden for a starting loop and a board missing from counts", () => {
  const counts = [
    {
      key: LOCAL,
      running: 0,
      archiveBlockers: 0,
      openGroups: 1,
      attention: 0,
      loops: [loop("g1")],
    },
  ];
  const items = switcherItems(boards, counts, LOCAL);
  assert.deepEqual(
    items.map((item) => liveText(item.liveCards)),
    [null, null],
  );
});

test("attentionLabel names the count", () => {
  assert.equal(attentionLabel(3), "3 items need attention");
  assert.equal(attentionLabel(1), "1 item needs attention");
  assert.equal(attentionLabel(1284), "1,284 items need attention");
});

test("liveText is null with no live cards and names the formatted count otherwise", () => {
  assert.equal(liveText(0), null);
  assert.equal(liveText(1), "1 live");
  assert.equal(liveText(1500), "1,500 live");
});
