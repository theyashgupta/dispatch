import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatHeader } from "./ChatHeader.js";

function renderHeader(branch?: string) {
  return renderToStaticMarkup(
    createElement(ChatHeader, {
      title: "Check the link",
      folder: "/work/app",
      branch,
      permission: "Ask before edits",
      pinned: false,
      renaming: false,
      links: [],
      clearDisabledReason: null,
      onRename: () => {},
      onSaveTitle: () => {},
      onCancelRename: () => {},
      onTogglePin: () => {},
      onMakeTicket: () => {},
      onDelete: () => {},
      onOpenLink: () => {},
      onNewChat: () => {},
      onClearContext: () => {},
    }),
  );
}

test("the worktree header gives the branch a screen reader label", () => {
  const html = renderHeader("chat/33333333");
  assert.ok(html.includes('<span class="sr-only">Branch </span>chat/33333333'));
  assert.ok(!renderHeader().includes("Branch "));
});
