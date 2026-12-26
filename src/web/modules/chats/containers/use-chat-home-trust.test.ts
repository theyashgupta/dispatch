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
import { chatsKeys } from "../queries/chats-queries.js";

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
  "draft",
  "loading",
  "failed",
  "fallback",
  "url",
  "trigger",
  "saved",
  "effort",
  "urlFailed",
  "refused",
] as const)
  test("home model selection during " + scenario, (t) =>
    leaveHome(t, false, scenario),
  );

async function leaveHome(
  t: TestContext,
  leaveEarly: boolean,
  scenario?:
    | "draft"
    | "picker"
    | "memory"
    | "link"
    | "error"
    | "loading"
    | "failed"
    | "fallback"
    | "url"
    | "trigger"
    | "saved"
    | "effort"
    | "urlFailed"
    | "refused",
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
    scenario === "urlFailed" ||
    scenario === "refused" ||
    scenario === "url" ||
    scenario === "loading" ||
    scenario === "failed" ||
    scenario === "fallback";
  let saved =
    scenario === "memory" || remembered
      ? JSON.stringify({
          provider: "codex",
          choices: {
            codex: { model: "b", effort: remembered ? "slow" : "removed" },
          },
        })
      : null;
  if (scenario === "saved")
    saved = JSON.stringify({
      provider: "claude",
      choices: { claude: { model: "gone", effort: "low" } },
    });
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
  const drafts = new Map<string, string>();
  const window = Object.assign(new EventTarget(), {
    document,
    sessionStorage: {
      getItem: (key: string) => drafts.get(key) ?? null,
      setItem: (key: string, value: string) => drafts.set(key, value),
      removeItem: (key: string) => drafts.delete(key),
    },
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
  let succeed = false;
  let pendingPost: Promise<Response> | undefined;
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
      if (
        scenario === "loading" ||
        scenario === "url" ||
        scenario === "urlFailed" ||
        scenario === "effort"
      )
        return waiting.then(() =>
          scenario === "urlFailed"
            ? Response.json({}, { status: 500 })
            : Response.json(catalog),
        );
      if (scenario === "error" || scenario === "failed")
        return Promise.resolve(Response.json({}, { status: 500 }));
      return Promise.resolve(Response.json(catalog));
    }
    if (typeof init?.body === "string") body = JSON.parse(init.body);
    if (init?.method === "POST") {
      requests++;
      if (pendingPost) return pendingPost;
      if (scenario === "refused")
        return Promise.resolve(
          Response.json(
            { error: "provider-not-ready", reason: "not-logged-in" },
            { status: 409 },
          ),
        );
      if (succeed) return Promise.resolve(Response.json({ id: "created" }));
      if (remembered || ["picker", "draft", "effort"].includes(scenario ?? ""))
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
  let draftLink: { model?: string; effort?: string } = {};
  let fromCardId: string | undefined;
  function Probe() {
    const home = ChatHomeContainer({
      fromCardId,
      start: {
        folder: "/repo",
        ...draftLink,
        ...(scenario === "effort" ? { effort: "high" } : {}),
        ...(scenario === "url" || scenario === "urlFailed"
          ? { model: "custom", effort: "high" }
          : {}),
        ...(scenario === "link" ? { model: "b", effort: "high" } : {}),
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
  const render = (key: number) =>
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(RouterContextProvider<typeof router>, {
          router,
          children: createElement(Probe, { key }),
        }),
      ),
    );
  act(() => render(0));
  if (scenario) {
    if (scenario === "trigger") {
      assert.equal(reads, 0);
      assert.equal(props.model?.providers[0]?.icon, "claude");
      assert.equal(props.model?.selection.modelId, null);
      return;
    }
    if (scenario === "saved" || scenario === "refused") {
      await act(async () => {
        await Promise.resolve();
      });
      assert.equal(reads, 1);
      if (scenario === "saved") {
        assert.equal(props.model?.selection.modelId, null);
        assert.equal(props.model?.providers[0].models[0].label, "A");
        assert.equal(saved?.includes("gone"), false);
      } else {
        await act(async () => {
          await send("hello", []);
        });
        assert.equal(props.feedback?.text, "Codex is not signed in.");
      }
      return;
    }
    if (
      scenario === "effort" ||
      scenario === "url" ||
      scenario === "urlFailed"
    ) {
      try {
        assert.equal(reads, 1);
        assert.equal(props.pending, scenario !== "effort");
      } finally {
        await act(() => {
          reply();
          return waiting;
        });
      }
      assert.equal(props.pending, false);
      if (scenario === "effort") {
        await act(async () => {
          await send("hello", []);
        });
        assert.deepEqual(body, {
          text: "hello",
          folder: "/repo",
          permissionMode: "ask",
          provider: "claude",
          modelChoice: { effort: "high" },
        });
        return;
      }
    }
    if (
      scenario === "loading" ||
      scenario === "url" ||
      scenario === "urlFailed"
    ) {
      try {
        assert.equal(props.pending, false);
        await act(async () => {
          void send("hello", []);
          await Promise.resolve();
        });
        assert.equal(requests, 1);
        assert.equal(reads, 1);
        assert.deepEqual(body, {
          text: "hello",
          folder: "/repo",
          permissionMode: "ask",
          provider: scenario === "url" ? "claude" : "codex",
          modelChoice:
            scenario === "loading"
              ? { model: "b", effort: "slow" }
              : { model: "custom", effort: "high" },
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
    if (scenario === "draft") {
      t.mock.method(router, "navigate", () => Promise.resolve());
      let key = 0;
      const remount = () =>
        act(async () => {
          render(++key);
          await Promise.resolve();
        });
      for (const [row, kept] of [
        ["remount with text", true],
        ["remount without text", false],
        ["remount with card prefill", true],
        ["different model", false],
        ["different effort", false],
        ["clear and retype", true],
        ["successful send", false],
        ["new draft during send", true],
        ["new card draft during send", true],
        ["unchanged card prefill sent", false],
        ["card retry with unchanged draft", false],
        ["refused send", true],
      ] as const) {
        drafts.clear();
        saved = null;
        fromCardId = row.includes("card") ? "card-1" : undefined;
        const retry = row === "card retry with unchanged draft";
        const title = retry ? "prefill" : "hello";
        if (fromCardId)
          client.setQueryData(chatsKeys.fromCard(fromCardId), {
            card: { id: fromCardId, title },
          });
        draftLink = row === "remount with text" ? { model: "custom" } : {};
        await remount();
        assert.equal(await submit("/model a"), true, row);
        const changed = row.endsWith("during send");
        const draftKey = fromCardId ? "new:" + fromCardId : "new";
        if (changed || (!fromCardId && row !== "remount without text"))
          drafts.set("dsp.draft." + draftKey, "hello");
        if (row === "different model") draftLink = { model: "custom" };
        if (row === "different effort") draftLink = { effort: "low" };
        if (row === "clear and retype") {
          drafts.delete("dsp.draft.new");
          act(() => render(key));
          drafts.set("dsp.draft.new", "hello");
          act(() => render(key));
        } else if (changed) {
          let finish!: (response: Response) => void;
          pendingPost = new Promise<Response>((resolve) => {
            finish = resolve;
          });
          let first!: Promise<boolean>;
          const before = requests;
          await act(async () => {
            first = send("hello", []);
            await Promise.resolve();
          });
          assert.equal(requests, before + 1, row);
          await remount();
          drafts.set("dsp.draft." + draftKey, "next");
          await act(async () => {
            finish(Response.json({ id: "created" }));
            assert.equal(await first, true, row);
          });
          pendingPost = undefined;
          await remount();
        } else if (
          retry ||
          row === "successful send" ||
          row === "unchanged card prefill sent" ||
          row === "refused send"
        ) {
          succeed = row !== "refused send";
          if (retry) drafts.set("dsp.draft." + draftKey, "B");
          const message = retry ? "prefill\nB" : "hello";
          assert.equal(await submit(message), succeed, row);
          succeed = false;
        } else await remount();
        if (fromCardId) assert.equal(props.preset?.text, title);
        assert.ok(props.draftKey);
        assert.equal(
          drafts.has("dsp.draft.model." + props.draftKey),
          kept,
          row,
        );
        body = undefined;
        const text = changed ? "next" : "hello";
        await submit(text);
        assert.deepEqual(
          body,
          {
            text,
            folder: "/repo",
            ...(fromCardId ? { fromCardId } : {}),
            permissionMode: "ask",
            ...(kept || draftLink.model || draftLink.effort
              ? { provider: "claude" }
              : {}),
            modelChoice: kept ? { model: "a" } : { model: "a", ...draftLink },
          },
          row,
        );
      }
      return;
    }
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
    if (scenario === "picker") assert.equal(reads, 0);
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
        if (scenario === "link") assert.equal(reads, 1);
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
    assert.equal(await submit("hello"), false);
    assert.deepEqual(body, {
      text: "hello",
      provider: "claude",
      permissionMode: "ask",
      folder: "/repo",
      modelChoice: { model: "a", effort: "low" },
    });
    pick("codex", "b");
    assert.equal(
      props.model?.providers[1].models[0].optionSets[0].value,
      "slow",
    );
    assert.equal(await submit("/effort removed"), false);
    assert.match(props.feedback?.text ?? "", /effort/i);
    assert.equal(requests, 1);
    assert.equal(await submit("hello"), false);
    assert.equal(requests, 2);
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
