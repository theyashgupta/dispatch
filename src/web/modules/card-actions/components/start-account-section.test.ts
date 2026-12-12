import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AccountOption } from "../domain/account-choice.js";
import {
  StartAccountList,
  StartAccountSection,
} from "./StartAccountSection.js";

const options: AccountOption[] = [
  { id: "a1", name: "Default", disabledReason: null },
  { id: "a2", name: "Team", disabledReason: "At its limit until 3:00 PM" },
  { id: "a3", name: "ex***@example.com", disabledReason: "Signed out" },
];

const section = (
  list: AccountOption[],
  sourceText: string | null = "Board default",
  extra: { selectedId?: string; note?: string | null } = {},
) =>
  renderToStaticMarkup(
    createElement(StartAccountSection, {
      options: list,
      selectedId: extra.selectedId ?? "a1",
      sourceText,
      note: extra.note ?? null,
      onPick: () => undefined,
    }),
  );

test("a preselect that cannot run shows its reason under the trigger", () => {
  const out = section(options, "Active account", { selectedId: "a3" });
  assert.match(out, /id="start-account-hint"[^>]*>Signed out</);
  assert.match(out, /aria-describedby="start-account-hint"/);
  assert.doesNotMatch(section(options), /start-account-hint/);
});

test("a preselect at a threshold limit says where the start goes", () => {
  const moved = options.map((o) =>
    o.id === "a2" ? { ...o, preselectNote: "With no pick, it moves" } : o,
  );
  const out = section(moved, "Active account", { selectedId: "a2" });
  assert.match(out, />At its limit until 3:00 PM\. With no pick, it moves</);
});

test("a dropped pick note wins over the reason", () => {
  const out = section(options, "Active account", {
    selectedId: "a3",
    note: "Team can no longer run.",
  });
  assert.match(out, />Team can no longer run\.</);
  assert.doesNotMatch(out, /id="start-account-hint"[^>]*>Signed out</);
});

const list = () =>
  renderToStaticMarkup(
    createElement(StartAccountList, {
      options,
      selectedId: "a1",
      onPick: () => undefined,
    }),
  );

test("the control is hidden with one account or none", () => {
  assert.equal(section(options.slice(0, 1)), "");
  assert.equal(section([]), "");
});

for (const source of ["This card", "Board default", "Active account"]) {
  test(`the trigger shows the name, then the source ${source}, then the chevron`, () => {
    const out = section(options, source);
    assert.match(out, />Account</);
    assert.match(
      out,
      new RegExp(
        `>Default</span><span class="[^"]*text-muted-foreground[^"]*">${source}</span></span><svg`,
      ),
    );
    assert.match(out, new RegExp(`aria-label="Account: Default, ${source}"`));
  });
}

test("after a pick the trigger shows only the name", () => {
  const out = section(options, null);
  assert.match(out, /aria-label="Account: Default"/);
  assert.doesNotMatch(
    out,
    /This card|Board default|Active account|text-muted-foreground">/,
  );
});

test("the trigger is full width with a border like the playbook select", () => {
  assert.match(
    section(options),
    /id="start-account"[^>]*class="[^"]*w-full[^"]*border-border[^"]*"/,
  );
});

test("a disabled option shows its reason and the chosen one has a check", () => {
  const out = list();
  assert.match(out, /At its limit until 3:00 PM/);
  assert.match(out, /Signed out/);
  assert.equal(out.match(/aria-disabled="true"/g)?.length, 2);
  assert.equal(out.match(/aria-label="Current account"/g)?.length, 1);
});

test("the closed control shows only the chosen display name and no other account", () => {
  assert.doesNotMatch(section(options), /Team|@/);
});

test("the control and its list add no email beside the display names", () => {
  const named = options.map((o) => ({
    ...o,
    name: o.name.replace("@", " at "),
  }));
  const props = { options: named, selectedId: "a1", onPick: () => undefined };
  const out =
    renderToStaticMarkup(
      createElement(StartAccountSection, {
        ...props,
        sourceText: "Active account",
        note: null,
      }),
    ) + renderToStaticMarkup(createElement(StartAccountList, props));
  assert.match(out, /ex\*\*\* at example\.com/);
  assert.doesNotMatch(out, /@/);
});
