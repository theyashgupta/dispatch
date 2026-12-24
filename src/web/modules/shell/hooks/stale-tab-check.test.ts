import assert from "node:assert/strict";
import { test } from "node:test";
import { checkTab, trackDrafts } from "./stale-tab-check.js";

test("a click protects drafts, attachments, sends and dialogs and a safe check reloads once", () => {
  let reloads = 0;
  let focused = 0;
  let dialog = false;
  let saved = "";
  const field = {
    type: "textarea",
    value: " ",
    focus: () => focused++,
    hasAttribute: (key: string) => key === "data-composer" || key === attribute,
  };
  let attribute = "";
  const page = {
    document: {
      querySelectorAll: () => [
        {
          ...field,
          type: "text",
          value: "pre-filled setting",
          hasAttribute: () => false,
        },
        {
          ...field,
          type: "search",
          value: "filter",
          hasAttribute: () => false,
        },
        field,
      ],
      querySelector: () => (dialog ? {} : null),
    },
    sessionStorage: {
      getItem: () => saved,
      setItem: (_key: string, value: string) => {
        saved = value;
      },
    },
    location: { reload: () => reloads++ },
  } as unknown as Window;
  assert.equal(checkTab(page, "2", true)?.draft, true);
  field.value = "";
  for (attribute of ["data-has-attachments", "data-send-pending"])
    assert.equal(checkTab(page, "2", true)?.draft, true);
  assert.equal(focused, 3);
  attribute = "";
  dialog = true;
  assert.deepEqual(checkTab(page, "2", true), { draft: false, dialog: true });
  assert.equal(reloads, 0);
  dialog = false;
  checkTab(page, "2", false);
  checkTab(page, "2", false);
  assert.equal(reloads, 1);
  checkTab(page, "2", true);
  assert.equal(reloads, 2);
});

for (const [name, type] of [
  ["AboutYouSection", "text"],
  ["MeetingNotesForm", "textarea"],
  ["PrFindingStage", "textarea"],
  ["LinearSection", "textarea"],
  ["other input", "email"],
]) {
  test(`${name} blocks reload only after an edit and until cleared`, () => {
    let reloads = 0;
    const field = Object.assign(new EventTarget(), {
      type,
      value: "saved",
      hasAttribute: () => false,
    });
    const document = Object.assign(field, {
      querySelector: () => null,
      querySelectorAll: () => [field],
    });
    const page = {
      document,
      sessionStorage: { getItem: () => null, setItem: () => {} },
      location: { reload: () => reloads++ },
    } as unknown as Window;
    const stop = trackDrafts(page.document);
    checkTab(page, "2", false);
    assert.equal(reloads, 1);
    field.value = "unsaved";
    field.dispatchEvent(new Event("input"));
    assert.equal(checkTab(page, "2", false)?.draft, true);
    assert.equal(reloads, 1);
    field.value = "";
    field.dispatchEvent(new Event("input"));
    checkTab(page, "2", false);
    assert.equal(reloads, 2);
    stop();
  });
}

test("a hidden prompt blocks reload while the answer is empty", () => {
  let reloads = 0;
  const field = {
    value: "",
    hasAttribute: (key: string) =>
      key === "data-composer" || key === "data-hidden-prompt",
  };
  const page = {
    document: { querySelectorAll: () => [field], querySelector: () => null },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    location: { reload: () => reloads++ },
  } as unknown as Window;
  assert.equal(checkTab(page, "2", false)?.draft, true);
  assert.equal(reloads, 0);
});
