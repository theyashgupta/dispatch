import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RemoteSection } from "./RemoteSection.js";

test("remote access has separate copy buttons for the public URL and access code", () => {
  const html = renderToStaticMarkup(
    createElement(RemoteSection, {
      tunnelState: {
        status: "on",
        url: "https://example.test",
        code: "123456",
      },
      pending: false,
      onEnable: () => {},
      onDisable: () => {},
    }),
  );
  assert.match(html, /aria-label="Copy public URL"/);
  assert.match(html, /aria-label="Copy access code"/);
});
