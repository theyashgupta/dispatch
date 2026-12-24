import assert from "node:assert/strict";
import { test } from "node:test";
import { DONE_LIMIT_MAX } from "../../../../shared/done-limit.js";
import { ticketLoading } from "./ticket-loading.js";

const base = {
  ticketCount: 60,
  loaded: 50,
  visible: 50,
  searching: false,
  loadFailed: false,
  doneTotal: 60,
  loadedDone: 50,
  doneLimit: 50,
};
const capped = {
  doneLimit: DONE_LIMIT_MAX,
  loadedDone: DONE_LIMIT_MAX,
  doneTotal: DONE_LIMIT_MAX + 1,
};
const gap = "50 of 60 tickets loaded";

for (const [name, changes, hint, button] of [
  ["failed fetch", { doneLimit: 100, loadFailed: true }, gap, "Load more"],
  [
    "failed final fetch during search",
    {
      ...capped,
      loadedDone: 4950,
      loadFailed: true,
      searching: true,
      visible: 0,
    },
    "No loaded tickets match",
    "Load more",
  ],
  ["gap", {}, gap, "Load more"],
  ["loading", { doneLimit: 100 }, gap, "Loading…"],
  [
    "search",
    { searching: true, visible: 3 },
    "3 of 50 loaded tickets match",
    "Load more",
  ],
  [
    "no matches",
    { searching: true, visible: 0 },
    "No loaded tickets match",
    "Load more",
  ],
  ["complete despite more Done cards", { ticketCount: 50 }, null, null],
  [
    "complete search",
    { ticketCount: 50, searching: true, visible: 0 },
    null,
    null,
  ],
  ["limit", capped, "Done card limit reached", null],
  ["last fetch", { ...capped, loadedDone: 4950 }, gap, "Loading…"],
  ["unknown tickets", { ticketCount: undefined }, null, "Load more"],
  [
    "unknown totals",
    { ticketCount: undefined, doneTotal: undefined },
    null,
    null,
  ],
  [
    "unknown tickets at limit",
    { ...capped, ticketCount: undefined },
    null,
    null,
  ],
  ["unknown Done total", { doneTotal: undefined }, gap, "Load more"],
  [
    "zero rows",
    { loaded: 0, visible: 0 },
    "0 of 60 tickets loaded",
    "Load more",
  ],
  ["one row", { loaded: 1, visible: 1 }, "1 of 60 tickets loaded", "Load more"],
] as const) {
  test(name, () => {
    assert.deepEqual(ticketLoading({ ...base, ...changes }), { hint, button });
  });
}
