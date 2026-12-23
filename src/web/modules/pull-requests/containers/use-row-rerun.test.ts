import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PrRow } from "../../../../shared/pr-rows.js";
import {
  prReviewKeys,
  pullRequestsKeys,
} from "../queries/pull-requests-queries.js";
import { PrDetailContainer } from "./PrDetailContainer.js";

const noop = () => undefined;

for (const back of [true, false]) {
  test(
    back
      ? "Back during lookup clears the busy row and reopening does not rerun"
      : "a cached lookup failure waits for the retry and keeps the local rerun",
    async (t) => {
      t.mock.timers.enable({ apis: ["setTimeout"] });
      const document = new EventTarget();
      const window = Object.assign(new EventTarget(), {
        document,
        HTMLIFrameElement: class {},
      });
      Object.assign(globalThis, {
        window,
        document,
        IS_REACT_ACT_ENVIRONMENT: true,
      });
      const container = Object.assign(new EventTarget(), {
        nodeType: 1,
        tagName: "DIV",
        ownerDocument: document,
      });
      const root = createRoot(container as unknown as Element);
      const client = new QueryClient({
        defaultOptions: {
          queries: { enabled: false, gcTime: Infinity, retry: false },
        },
      });
      t.after(() => {
        act(() => root.unmount());
        client.clear();
        for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"])
          Reflect.deleteProperty(globalThis, key);
      });
      const row = {
        owner: "acme",
        name: "api",
        repo: "acme/api",
        number: 12,
      } as PrRow;
      const queryKey = pullRequestsKeys.detail(row.owner, row.name, row.number);
      client.setQueryData(prReviewKeys.session("acme__api__12"), {
        state: "live",
        runs: [
          {
            id: "run",
            status: "failed",
            playbook: "P",
            model: "claude-opus-5-5",
            effort: "high",
            capUsd: 3,
          },
        ],
      });
      client.setQueryData(prReviewKeys.playbooks("colleague"), {
        valid: [{ name: "P" }],
      });
      if (!back)
        client.setQueryData(queryKey, { ok: false, error: "not-found" });
      let finishLookup!: (value: unknown) => void;
      const lookup = client.fetchQuery({
        queryKey,
        queryFn: () =>
          new Promise<unknown>((resolve) => {
            finishLookup = resolve;
          }),
        staleTime: 0,
      });
      let requested: { mode: "review" } | null = { mode: "review" };
      let opened = false;
      function Probe() {
        PrDetailContainer({
          row,
          requested,
          onHandled: () => {
            requested = null;
          },
          chatLayout: { expanded: false, onChange: noop },
          scopeId: "detail",
          login: null,
          pinned: false,
          onBack: noop,
          onNotice: noop,
          onGone: noop,
          renderStartDialog: () => {
            opened = true;
            return null;
          },
        });
        return null;
      }
      const render = () =>
        act(() =>
          root.render(
            createElement(
              QueryClientProvider,
              { client },
              createElement(Probe),
            ),
          ),
        );
      render();
      assert.equal(opened, false);
      if (back) act(() => root.render(null));
      const busy = requested !== null;
      if (!back) render();
      await act(async () => {
        finishLookup({
          ok: true,
          detail: {
            state: "open",
            headSha: "abcdef12345",
            base: "main",
            head: "fix",
          },
        });
        await lookup;
        t.mock.timers.tick(0);
      });
      render();
      assert.equal(opened, !back);
      assert.equal(
        busy,
        false,
        "the list must release the request before the lookup ends",
      );
    },
  );
}
