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

test("home loads choices for commands, remembers each provider and refuses unsupported efforts before sending", (t) =>
  leaveHome(t, false, "picker"));
test("a catalog error still sends the default request", (t) =>
  leaveHome(t, false, "error"));
test("home refuses a saved effort that is absent from the list", (t) =>
  leaveHome(t, false, "memory"));
test("home refuses an unsupported effort from a link", (t) =>
  leaveHome(t, false, "link"));

for (const scenario of [
  "loading",
  "failed",
  "fallback",
  "url",
  "trigger",
] as const)
  test("home model selection during " + scenario, (t) =>
    leaveHome(t, false, scenario),
  );

async function leaveHome(
  t: TestContext,
  leaveEarly: boolean,
  scenario?:
    | "picker"
    | "memory"
    | "link"
    | "error"
    | "loading"
    | "failed"
    | "fallback"
    | "url"
    | "trigger",
) {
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
  const remembered =
    scenario === "loading" || scenario === "failed" || scenario === "fallback";
  let saved =
    scenario === "memory" || remembered
      ? JSON.stringify({
          provider: "codex",
          choices: {
            codex: { model: "b", effort: remembered ? "slow" : "removed" },
          },
        })
      : null;
  const catalog = [
    {
      id: "claude",
      label: "Claude",
      state: "ready",
      models: [{ value: "a", label: "A", efforts: ["low"] }],
    },
    {
      id: "codex",
      label: "Codex",
      state: scenario === "fallback" ? "not-logged-in" : "ready",
      models: [
        {
          value: "b",
          label: "B",
          efforts: ["fast", "slow"],
          defaultEffort: "fast",
        },
      ],
    },
  ];
  const window = Object.assign(new EventTarget(), {
    document,
    localStorage: {
      getItem: () => saved,
      setItem: (_key: string, value: string) => {
        saved = value;
      },
    },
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
  let body: unknown;
  let reads = 0;
  let reply!: () => void;
  const waiting = new Promise<void>((resolve) => {
    reply = resolve;
  });
  t.mock.method(globalThis, "fetch", (_url: string, init?: RequestInit) => {
    if (_url === "/api/providers/models") {
      reads++;
      if (scenario === "loading")
        return waiting.then(() => Response.json(catalog));
      if (scenario === "error" || scenario === "failed")
        return Promise.resolve(Response.json({}, { status: 500 }));
      return Promise.resolve(Response.json(catalog));
    }
    if (typeof init?.body === "string") body = JSON.parse(init.body);
    if (init?.method === "POST") {
      requests++;
      if (remembered || scenario === "url")
        return Promise.resolve(
          Response.json(
            { error: "invalid-model", message: "Model refused" },
            { status: 400 },
          ),
        );
      if (scenario === "error")
        return Promise.resolve(
          Response.json({ error: "failed" }, { status: 500 }),
        );
    }
    return waiting.then(() =>
      Response.json(
        { error: "folder-untrusted", folder: "/repo" },
        { status: 409 },
      ),
    );
  });
  let send!: ComponentProps<typeof ChatComposer>["onSend"];
  let props!: ComponentProps<typeof ChatComposer>;
  let open = false;
  function Probe() {
    const home = ChatHomeContainer({
      start: {
        folder: "/repo",
        ...(scenario === "url" ? { model: "custom", effort: "high" } : {}),
        ...(scenario === "link" ? { model: "b", effort: "removed" } : {}),
      },
    }) as ReactElement<{
      composer: ReactElement<ComponentProps<typeof ChatComposer>>;
      children: ReactNode;
    }>;
    props = home.props.composer.props;
    send = props.onSend;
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
  if (scenario) {
    if (scenario === "trigger") {
      assert.equal(reads, 0);
      assert.equal(props.model?.providers[0]?.icon, "claude");
      assert.equal(props.model?.selection.modelId, null);
      return;
    }
    if (scenario === "loading" || scenario === "url") {
      try {
        assert.equal(props.pending, false);
        await act(async () => {
          void send("hello", []);
          await Promise.resolve();
        });
        assert.equal(requests, 1);
        assert.equal(reads, scenario === "url" ? 0 : 1);
        assert.deepEqual(body, {
          text: "hello",
          folder: "/repo",
          permissionMode: "ask",
          ...(scenario === "url"
            ? { modelChoice: { model: "custom", effort: "high" } }
            : {
                provider: "codex",
                modelChoice: { model: "b", effort: "slow" },
              }),
        });
        assert.equal(props.feedback?.text, "Model refused");
      } finally {
        await act(() => {
          reply();
          return waiting;
        });
      }
      return;
    }
    reply();
    const submit = async (text: string) => {
      let result = false;
      await act(async () => {
        result = await send(text, []);
      });
      return result;
    };
    if (scenario === "failed" || scenario === "fallback") {
      await act(async () => {
        await Promise.resolve();
      });
      if (scenario === "fallback") {
        assert.equal(props.model?.selection.providerId, "claude");
        assert.match(
          props.model?.note?.text ?? "",
          /Codex.*not signed in.*Claude/i,
        );
      } else {
        assert.equal(props.model?.selection.providerId, "codex");
        await submit("hello");
        assert.deepEqual(body, {
          text: "hello",
          folder: "/repo",
          provider: "codex",
          permissionMode: "ask",
          modelChoice: { model: "b", effort: "slow" },
        });
        assert.equal(props.feedback?.text, "Model refused");
      }
      return;
    }
    if (scenario === "picker" || scenario === "link") assert.equal(reads, 0);
    if (scenario === "error") {
      await act(async () => {
        props.model?.onOpen();
        await Promise.resolve();
      });
      assert.match(props.model?.listMessage ?? "", /Could not load/);
      assert.equal(reads, 1);
      await submit("hello");
      assert.equal(requests, 1);
      assert.deepEqual(body, {
        text: "hello",
        permissionMode: "ask",
        folder: "/repo",
      });
      return;
    }
    if (scenario !== "picker") {
      await act(async () => {
        if (scenario === "link") props.model?.onOpen();
        await Promise.resolve();
      });
      assert.equal(await submit("hello"), false);
      assert.match(props.feedback?.text ?? "", /effort/i);
      assert.equal(requests, 0);
      return;
    }
    assert.equal(await submit("/model a"), true);
    assert.equal(await submit("/effort low"), true);
    const pick = (providerId: string, modelId: string) =>
      act(() => {
        props.model?.onPick({ kind: "model", providerId, modelId });
      });
    pick("codex", "b");
    assert.equal(props.account, null);
    assert.equal(props.model?.selection.providerId, "codex");
    assert.equal(
      props.model?.providers[1].models[0].optionSets[0].value,
      "fast",
    );
    assert.equal(await submit("/effort slow"), true);
    pick("claude", "a");
    assert.equal(
      props.model?.providers[0].models[0].optionSets[0].value,
      "low",
    );
    pick("codex", "b");
    assert.equal(
      props.model?.providers[1].models[0].optionSets[0].value,
      "slow",
    );
    assert.equal(await submit("/effort removed"), false);
    assert.match(props.feedback?.text ?? "", /effort/i);
    assert.equal(requests, 0);
    assert.equal(await submit("hello"), false);
    assert.equal(requests, 1);
    assert.deepEqual(body, {
      text: "hello",
      provider: "codex",
      permissionMode: "ask",
      folder: "/repo",
      modelChoice: { model: "b", effort: "slow" },
    });
    assert.ok(!open);
    return;
  }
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
