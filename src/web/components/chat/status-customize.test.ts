import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { STATUS_VALUES } from "../../../shared/status-values.js";
import { StatusOptions } from "./StatusCustomize.js";

test("options put selected values first and only enable possible moves", () => {
  const html = renderToStaticMarkup(
    createElement(StatusOptions, {
      selection: ["cost", "model"],
      onChange: () => undefined,
    }),
  );
  const labels = [...html.matchAll(/<label[^>]*>([^<]+)<\/label>/g)].map(
    (match) => match[1],
  );
  const order = [
    "cost",
    "model",
    ...STATUS_VALUES.map((value) => value.id).filter(
      (id) => id !== "cost" && id !== "model",
    ),
  ];
  assert.deepEqual(
    labels,
    order.map((id) => STATUS_VALUES.find((value) => value.id === id)?.label),
  );
  assert.equal(html.match(/role="checkbox"/g)?.length, STATUS_VALUES.length);
  assert.equal(html.match(/aria-checked="true"/g)?.length, 2);
  const buttons = [
    ...html.matchAll(/<button[^>]*aria-label="Move ([^"]+)"[^>]*>/g),
  ];
  assert.doesNotMatch(html, / disabled=/);
  assert.equal(buttons.length, (STATUS_VALUES.length - 1) * 2);
  assert.deepEqual(
    buttons
      .filter((match) => match[0].includes('aria-disabled="false"'))
      .map((match) => match[1]),
    ["Cost of this session down", "Model up"],
  );
  assert.match(html, />Reset</);
});

test("context has a checkbox only and the next row cannot move above it", () => {
  const html = renderToStaticMarkup(
    createElement(StatusOptions, {
      selection: ["context", "model", "cost"],
      onChange: () => undefined,
    }),
  );
  assert.match(html, />Context window<\/label>/);
  assert.doesNotMatch(html, /aria-label="Move Context window/);
  const up = html.match(/<button[^>]*aria-label="Move Model up"[^>]*>/)?.[0];
  assert.ok(up);
  assert.match(up, /aria-disabled="true"/);
  assert.doesNotMatch(up, / disabled=/);
});
