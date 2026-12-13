import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AccountOption } from "../../shared/account-options.js";
import { AccountList } from "./AccountList.js";

const options: AccountOption[] = [
  { id: "a1", name: "Default", disabledReason: null },
  { id: "a2", name: "Team", disabledReason: "At its limit until 3:00 PM" },
  { id: "a3", name: "ex***@example.com", disabledReason: "Signed out" },
];

test("a disabled option shows its reason and the chosen one has a check", () => {
  const out = renderToStaticMarkup(
    createElement(AccountList, {
      options,
      selectedId: "a1",
      onPick: () => undefined,
    }),
  );
  assert.match(out, /At its limit until 3:00 PM/);
  assert.match(out, /Signed out/);
  assert.equal(out.match(/aria-disabled="true"/g)?.length, 2);
  assert.equal(out.match(/aria-label="Current account"/g)?.length, 1);
});
