import assert from "node:assert/strict";
import { test } from "node:test";
import { Children, createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HANDOFF_COMMAND_REASON } from "../../../../shared/chats.js";
import { ChatRowMenu } from "./ChatRowMenu.js";

test("only a pending handoff adds a reason below Clear context", () => {
  const busy = "Wait for the turn to finish.";
  for (const reason of [busy, HANDOFF_COMMAND_REASON]) {
    function Probe() {
      const menu = ChatRowMenu({
        trigger: null,
        pinned: false,
        onRename: () => {},
        onTogglePin: () => {},
        onMakeTicket: () => {},
        onDelete: () => {},
        onClearContext: () => {},
        clearDisabledReason: reason,
      });
      function inspect(node: ReactNode): ReactNode {
        if (
          !isValidElement<{
            children?: ReactNode;
            title?: string;
            disabled?: boolean;
          }>(node)
        )
          return null;
        if (node.props.title === reason) {
          assert.equal(node.props.disabled, true);
          return node.props.children;
        }
        return Children.map(node.props.children, inspect);
      }
      return inspect(menu);
    }
    const html = renderToStaticMarkup(createElement(Probe));
    assert.match(html, /Clear context/);
    assert.equal(html.includes(reason), reason === HANDOFF_COMMAND_REASON);
  }
});
