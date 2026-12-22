import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  DEFAULT_BOARD_KEY,
  parseBoardKey,
} from "../../../../shared/board-key.js";
import { workspaceFoldersKeys } from "../../../queries/workspace-folders-queries.js";
import type { StartDialog } from "../components/StartDialog.js";
import { ReviewStartContainer } from "./ReviewStartContainer.js";

const extraRepos = [{ path: "/team/lib", base: "release" }];
const team = parseBoardKey("TEAM")!;

function reviewDialog(t: TestContext, late = false) {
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
  t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(
      Response.json({
        repos: [
          { path: "/team/app", name: "app", base: "main" },
          { path: "/team/lib", name: "lib", base: "main" },
          { path: "/team/api", name: "api", base: "main" },
        ],
      }),
    ),
  );
  client.setQueryData(workspaceFoldersKeys.folders(DEFAULT_BOARD_KEY), {
    folders: [],
    lastUsed: null,
  });
  client.setQueryData(workspaceFoldersKeys.folders(team), {
    folders: ["/team"],
    lastUsed: null,
  });
  let dialog!: ComponentProps<typeof StartDialog>;
  let sent: unknown;
  const props: ComponentProps<typeof ReviewStartContainer> = {
    title: "Review",
    repository: "org/app",
    base: "main",
    kept: "/team/app",
    pending: false,
    error: null,
    refusal: null,
    reviewAccount: undefined,
    clones: null,
    extraRepos: late ? undefined : extraRepos,
    onFolderChange: async () => {},
    onStart: (pick) => {
      sent = pick.extraRepos;
    },
    onClose: () => {},
  };
  function Probe() {
    dialog = ReviewStartContainer(props).props as ComponentProps<
      typeof StartDialog
    >;
    return null;
  }
  const render = async () => {
    await act(() => {
      root.render(
        createElement(QueryClientProvider, { client }, createElement(Probe)),
      );
      return Promise.resolve();
    });
  };
  return {
    props,
    render,
    get dialog() {
      return dialog;
    },
    get sent() {
      return sent;
    },
  };
}

test("Add folder keeps a tick and a base edit made while the request is pending", async (t) => {
  const view = reviewDialog(t);
  view.props.clones = ["/team/app", "/other/app"];
  view.props.contextBoard = team;
  await view.render();
  const fetchRepos = globalThis.fetch;
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  t.mock.method(globalThis, "fetch", (url: string, init?: RequestInit) =>
    init?.method === "POST" ? pending : fetchRepos(url, init),
  );
  let adding!: Promise<string | null>;
  await act(() => {
    adding = view.dialog.workspace.onAddFolder("/other");
    return Promise.resolve();
  });
  act(() => view.dialog.workspace.onToggleRepo("/team/api"));
  act(() => view.dialog.workspace.onBaseChange("/team/lib", "next"));
  await act(async () => {
    finish(
      Response.json({
        repos: [{ path: "/other/app", name: "app", base: "main" }],
      }),
    );
    assert.equal(await adding, null);
  });
  await view.render();
  assert.equal(view.dialog.workspace.selectedFolder, "/other");
  assert.deepEqual(
    [
      view.dialog.workspace.toggles["/team/api"],
      view.dialog.workspace.bases["/team/lib"],
    ],
    [true, "next"],
  );
  view.dialog.onStart();
  assert.deepEqual(view.sent, [
    { path: "/team/lib", base: "next" },
    { path: "/team/api", base: "main" },
  ]);
});

for (const late of [false, true]) {
  test(
    late
      ? "late review context seeds ticks and bases once"
      : "pending or failed clones cannot report missing context and a refetch keeps the first board",
    async (t) => {
      const view = reviewDialog(t, late);
      const { props, render } = view;
      await render();
      if (!late) {
        assert.deepEqual(view.dialog.workspace.missingRepos ?? [], []);
        assert.equal(view.dialog.canStart, false);
        props.error = "Could not read clones";
        await render();
        assert.deepEqual(view.dialog.workspace.missingRepos ?? [], []);
      }
      props.error = null;
      props.clones = ["/team/app"];
      props.contextBoard = team;
      props.extraRepos = extraRepos;
      await render();
      assert.equal(view.dialog.workspace.selectedFolder, "/team");
      assert.equal(view.dialog.workspace.toggles["/team/lib"], true);
      assert.equal(view.dialog.workspace.bases["/team/lib"], "release");
      await render();
      assert.equal(view.dialog.canStart, true);
      view.dialog.onStart();
      assert.deepEqual(view.sent, extraRepos);
      act(() => view.dialog.workspace.onToggleRepo("/team/lib"));
      props.contextBoard = DEFAULT_BOARD_KEY;
      props.extraRepos = [...extraRepos];
      await render();
      assert.equal(view.dialog.workspace.selectedFolder, "/team");
      assert.equal(view.dialog.workspace.toggles["/team/lib"], false);
      props.clones = null;
      await render();
      assert.deepEqual(view.dialog.workspace.missingRepos ?? [], []);
      assert.equal(view.dialog.canStart, false);
    },
  );
}
