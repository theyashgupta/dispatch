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
import { openDraft } from "@/components/chat/composer-draft";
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
  const sessionStorage = (items: Map<string, string>) => ({
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  });
  const window = Object.assign(new EventTarget(), {
    document,
    sessionStorage: sessionStorage(drafts),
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
  let delayed: Promise<Response> | undefined;
  let succeed = false;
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
      if (delayed) return delayed;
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
      const pickKey = "dsp.draft.model.new";
      const files = [{ name: "a.txt", data: "QQ==" }];
      for (const [row, refused] of [
        ["refused here", true],
        ["refused while away", true],
        ["return before refusal", true],
        ["accepted while away", false],
        ["pick again", false],
        ["pick another model", false],
        ["pick in another tab", false],
      ] as const) {
        drafts.clear();
        saved = null;
        await remount();
        assert.equal(await submit("/model a"), true, row);
        const draft = openDraft("new");
        const settle = draft.begin(false, false);
        let respond!: (value: Response) => void;
        delayed = new Promise<Response>((resolve) => {
          respond = resolve;
        });
        let pending!: Promise<boolean>;
        await act(async () => {
          pending = send("", files);
          await Promise.resolve();
        });
        if (row !== "refused here") act(() => root.render(null));
        const other = new Map<string, string>();
        if (row === "pick in another tab") {
          Object.assign(globalThis, {
            window: Object.assign(new EventTarget(), window, {
              sessionStorage: sessionStorage(other),
            }),
          });
          await remount();
          assert.equal(await submit("/model a"), true, row);
        }
        const repick = row === "pick again" || row === "pick another model";
        if (repick || row === "return before refusal") {
          await remount();
          if (repick) {
            drafts.set("dsp.draft.new", "next");
            const same = row === "pick again";
            act(() => {
              props.model?.onPick({
                kind: "model",
                providerId: same ? "claude" : "codex",
                modelId: same ? "a" : "b",
              });
            });
            assert.equal(props.model?.selection.modelId, same ? "a" : "b", row);
          }
        }
        const current = drafts.get(pickKey);
        assert.ok(current, row);
        await act(async () => {
          respond(
            refused
              ? Response.json({ error: "invalid-model" }, { status: 400 })
              : Response.json({ id: "created" }),
          );
          assert.equal(await pending, !refused, row);
        });
        if (row === "pick in another tab") {
          Object.assign(globalThis, { window });
          assert.ok(other.has(pickKey), row);
        }
        delayed = undefined;
        if (refused && row !== "refused here")
          draft.returnFiles([
            {
              id: "1",
              name: "a.txt",
              size: 1,
              kind: "text",
              bytes: new Uint8Array([65]),
              url: null,
            },
          ]);
        settle(!refused);
        if (row === "refused while away") await remount();
        if (!refused) {
          assert.equal(drafts.get(pickKey), repick ? current : undefined, row);
          continue;
        }
        if (row !== "refused here")
          assert.equal(openDraft("new").takeFiles().length, 1, row);
        assert.ok(drafts.has(pickKey), row);
        succeed = true;
        await act(async () => {
          assert.equal(await send("", files), true, row);
        });
        succeed = false;
        assert.deepEqual(
          body,
          {
            text: "",
            attachments: files,
            folder: "/repo",
            provider: "claude",
            permissionMode: "ask",
            modelChoice: { model: "a" },
          },
          row,
        );
        assert.equal(drafts.has(pickKey), false, row);
      }
      for (const [row, kept] of [
        ["remount with text", true],
        ["remount without text", false],
        ["remount with card prefill", true],
        ["different model", false],
        ["different effort", false],
        ["clear and retype", true],
        ["successful send", false],
        ["refused send", true],
      ] as const) {
        drafts.clear();
        saved = null;
        fromCardId = row === "remount with card prefill" ? "card-1" : undefined;
        if (fromCardId)
          client.setQueryData(chatsKeys.fromCard(fromCardId), {
            card: { id: fromCardId, title: "hello" },
          });
        draftLink = row === "remount with text" ? { model: "custom" } : {};
        await remount();
        assert.equal(await submit("/model a"), true, row);
        if (!fromCardId && row !== "remount without text")
          drafts.set("dsp.draft.new", "hello");
        if (row === "different model") draftLink = { model: "custom" };
        if (row === "different effort") draftLink = { effort: "low" };
        if (row === "clear and retype") {
          drafts.delete("dsp.draft.new");
          act(() => render(key));
          drafts.set("dsp.draft.new", "hello");
          act(() => render(key));
        } else if (row === "successful send" || row === "refused send") {
          succeed = row === "successful send";
          assert.equal(await submit("hello"), succeed, row);
          succeed = false;
        } else await remount();
        if (fromCardId) assert.equal(props.preset?.text, "hello");
        assert.ok(props.draftKey);
        assert.equal(
          drafts.has("dsp.draft.model." + props.draftKey),
          kept,
          row,
        );
        body = undefined;
        await submit("hello");
        assert.deepEqual(
          body,
          {
            text: "hello",
            folder: "/repo",
            ...(fromCardId ? { fromCardId } : {}),
            permissionMode: "ask",
            ...(kept || draftLink.model || draftLink.effort
              ? { provider: "claude" }
              : { modelRemembered: true }),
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
