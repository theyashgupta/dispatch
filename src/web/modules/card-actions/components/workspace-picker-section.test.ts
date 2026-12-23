import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RepoRow } from "./RepoRow.js";
import { MissingReviewRepos } from "./WorkspacePickerSection.js";

test("the dialog identifies each missing repository and explains what Start does", () => {
  const render = (paths: string[], newChat = true) =>
    renderToStaticMarkup(createElement(MissingReviewRepos, { paths, newChat }));
  const html = render(["/old/api", "/old/lib"]);
  assert.match(html, /\/old\/api/);
  assert.match(html, /\/old\/lib/);
  assert.equal(html.match(/No longer in the workspace/g)?.length, 2);
  assert.match(html, /The review will start in a new chat, without/);
  assert.doesNotMatch(render(["/new/lib"], false), /new chat/);
  assert.equal(render([]), "");
});

test("the row and base control distinguish two repos with the same name", () => {
  const render = (outsideFolder: boolean) =>
    renderToStaticMarkup(
      createElement(RepoRow, {
        repo: {
          name: "lib",
          path: outsideFolder ? "/other/lib" : "/work/lib",
          base: "main",
          outsideFolder,
        },
        checked: true,
        base: "main",
        onToggle: () => {},
        onBaseChange: () => {},
      }),
    );
  assert.match(render(true), /<label[^>]*>.*>\/other\/lib<.*<\/label>/);
  assert.match(render(true), /aria-label="Edit base branch for \/other\/lib"/);
  assert.match(render(false), /aria-label="Edit base branch for lib"/);
});
