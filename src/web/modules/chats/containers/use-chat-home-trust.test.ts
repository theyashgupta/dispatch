import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  act,
  Children,
  createElement,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  notifyManager,
  defaultScheduler,
} from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import type { ChatComposer } from "@/components/chat/ChatComposer";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ChatHomeContainer } from "./ChatHomeContainer.js";

test("leaving chat home refuses an open trust request", (t) =>
  leaveHome(t, false));
test("leaving chat home before the trust response refuses the request", (t) =>
  leaveHome(t, true));

async function leaveHome(t: TestContext, leaveEarly: boolean) {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ["/"] }),
    context: {
      appStore: {
        getState: () => ({ board: "LOCAL" }),
        subscribe: () => () => {},
      },
    },
  });
  await router.load();
  notifyManager.setScheduler(queueMicrotask);
  t.after(() => notifyManager.setScheduler(defaultScheduler));
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false, retry: false } },
  });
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
  t.after(() => {
    act(() => root.unmount());
    client.clear();
    for (const name of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"])
      Reflect.deleteProperty(globalThis, name);
  });
  let requests = 0;
  let reply!: () => void;
  const waiting = new Promise<void>((resolve) => {
    reply = resolve;
  });
  t.mock.method(globalThis, "fetch", (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") requests++;
    return waiting.then(() =>
      Response.json(
        { error: "folder-untrusted", folder: "/repo" },
        { status: 409 },
      ),
    );
  });
  let send!: ComponentProps<typeof ChatComposer>["onSend"];
  let open = false;
  function Probe() {
    const home = ChatHomeContainer({
      start: { folder: "/repo" },
    }) as ReactElement<{
      composer: ReactElement<ComponentProps<typeof ChatComposer>>;
      children: ReactNode;
    }>;
    send = home.props.composer.props.onSend;
    open = Children.toArray(home.props.children).some(
      (child) => isValidElement(child) && child.type === ConfirmDialog,
    );
    return null;
  }
  act(() =>
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(RouterContextProvider<typeof router>, {
          router,
          children: createElement(Probe),
        }),
      ),
    ),
  );
  if (!leaveEarly) reply();
  let accepted: boolean | undefined;
  await act(() => {
    void send("D", []).then((ok) => {
      accepted = ok;
    });
    return Promise.resolve();
  });
  if (leaveEarly) {
    assert.equal(requests, 1);
    assert.ok(!open);
  } else assert.ok(open);
  await act(() => {
    root.render(null);
    return Promise.resolve();
  });
  if (leaveEarly)
    await act(() => {
      reply();
      return waiting;
    });
  assert.equal(accepted, false);
  assert.equal(requests, 1);
}
