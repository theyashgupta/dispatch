import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UpdatesSection } from "./UpdatesSection.js";

test("the setting defaults to tell and explains errors", () => {
  const render = (settingsError: boolean) =>
    renderToStaticMarkup(
      createElement(UpdatesSection, {
        status: undefined,
        loadError: false,
        phase: { kind: "idle" },
        onRunUpdate: () => {},
        settingsError,
        onModeChange: () => {},
        saving: false,
        saveError: false,
      }),
    );
  assert.match(render(false), /Tell me/);
  assert.match(render(false), /disabled/);
  assert.match(render(true), /load the update setting/);
});
