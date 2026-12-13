import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AccountOption } from "../../shared/account-options.js";
import { AccountPicker } from "./AccountPicker.js";

const options: AccountOption[] = [
  { id: "__active__", name: "Use the active account", disabledReason: null },
  { id: "a3", name: "ex***@example.com", disabledReason: "Signed out" },
];

const picker = (sourceText: string | null, hintId: string | null) =>
  renderToStaticMarkup(
    createElement(AccountPicker, {
      id: "policy-default-account",
      label: "Default account",
      options,
      selectedId: "__active__",
      name: "Use the active account",
      sourceText,
      hintId,
      onPick: () => undefined,
    }),
  );

test("the trigger names the label and the chosen account", () => {
  const out = picker(null, null);
  assert.match(out, /id="policy-default-account"/);
  assert.match(out, /aria-label="Default account: Use the active account"/);
  assert.doesNotMatch(out, /aria-describedby/);
});

test("a source and a hint id reach the trigger", () => {
  const out = picker("Board default", "policy-default-account-hint");
  assert.match(
    out,
    /aria-label="Default account: Use the active account, Board default"/,
  );
  assert.match(out, /aria-describedby="policy-default-account-hint"/);
});

test("the closed picker shows only the chosen name", () => {
  assert.doesNotMatch(picker(null, null), /example\.com/);
});
