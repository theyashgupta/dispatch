import assert from "node:assert/strict";
import { test } from "node:test";
import {
  act,
  Children,
  createElement,
  isValidElement,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  defaultScheduler,
  notifyManager,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { chatSendFailureCopy } from "@/modules/chats/domain/chat-state";
import { useChatQueue } from "@/queries/chat-queue-queries";
import { useSessionChat } from "@/queries/use-session-chat";
import { ChatComposer } from "@/components/chat/ChatComposer";
import { StopButton } from "@/components/chat/StopButton";

interface Props {
  children?: ReactNode;
  "data-composer"?: string;
  "aria-label"?: string;
  readOnly: boolean;
  value: string;
  attachments?: { name: string }[];
  onChange: (e: { target: { value: string } }) => void;
  onKeyDown: (e: {
    key: string;
    nativeEvent: { key: string };
    currentTarget: {
      value: string;
      selectionStart: number;
      selectionEnd: number;
    };
    preventDefault: () => void;
  }) => void;
  onDrop?: (e: {
    dataTransfer: { files: File[]; types: string[] };
    preventDefault: () => void;
  }) => void;
}
type Post = {
  id: string;
  text: string;
  attachments?: { name: string; data: string }[];
};
const owner = { chatId: "one" },
  sessionId = "chat:one",
  key = "dsp.send." + sessionId;
const conflicts: { error: string; message?: string; shown: RegExp }[] = [
  {
    error: "update-installing",
    shown: /Dispatch is installing an update. Send again in a minute/,
  },
  {
    error: "update-installing",
    message: "Update in progress. Send again soon.",
    shown: /Update in progress. Send again soon/,
  },
  {
    error: "worktree-missing",
    message: "The working folder is missing.",
    shown: /working folder is missing/,
  },
  { error: "terminal-open", shown: /Close the terminal/ },
  { error: "no-live-session", shown: /no live terminal/ },
  { error: "run-in-progress", shown: /still starting/ },
  { error: "session-busy", shown: /still being typed/ },
  { error: "session-state-refused", shown: /can't take input/ },
  { error: "session-changed", shown: /changed session/ },
  { error: "queue-full", shown: /queue is full/ },
  { error: "cap-reached", shown: /spend cap/ },
  { error: "steer-refused", shown: /cannot take a message/ },
  { error: "id-conflict", shown: /Couldn't send the message/ },
  { error: "no-stream-session", shown: /Couldn't send the message/ },
  {
    error: "uploads-refused",
    message: "Cannot save files.",
    shown: /Cannot save files/,
  },
  {
    error: "resume-refused",
    message: "Cannot resume this session.",
    shown: /The saved conversation could not be resumed\. The session is still parked\./,
  },
  {
    error: "stream-running",
    message: "A session is running.",
    shown: /A session is running/,
  },
  { error: "memory-pressure", message: "Close an app.", shown: /Close an app/ },
  { error: "chat-cap-reached", message: "Stop a chat.", shown: /Stop a chat/ },
  { error: "provider-not-ready", shown: /could not be checked/ },
  { error: "still-storing", shown: /Press Send to try the same message again/ },
  {
    error: "future-refusal",
    message: "Please retry later.",
    shown: /Please retry later/,
  },
];
const columns = [
  "leave",
  "reload",
  "stored",
  "still-storing",
  "removed",
  400,
  404,
  413,
  500,
  401,
  409,
  "typed-413",
  "typed-stored",
  "gone-413",
  "gone-stored",
  "gone-lost",
  "resend-gone-stored",
  "resend-gone-413",
  "resend-409-gone-stored",
] as const;

test("composer delivery table keeps one id and the right draft through each transition", async (t) => {
  const document = Object.assign(new EventTarget(), { body: {} });
  const storage = new Map<string, string>();
  const newWindow = () =>
    Object.assign(new EventTarget(), {
      document,
      HTMLIFrameElement: class {},
      sessionStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
        removeItem: (k: string) => storage.delete(k),
      },
    });
  Object.assign(globalThis, {
    window: newWindow(),
    document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: "DIV",
      ownerDocument: document,
    }) as unknown as Element,
  );
  const createClient = () =>
    new QueryClient({
      defaultOptions: { queries: { enabled: false, retry: false } },
    });
  let client = createClient();
  notifyManager.setScheduler(queueMicrotask);
  t.after(() => {
    act(() => root.unmount());
    client.clear();
    notifyManager.setScheduler(defaultScheduler);
    for (const k of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"])
      Reflect.deleteProperty(globalThis, k);
  });
  const posts: Post[] = [],
    errors: string[] = [];
  let receipt: "missing" | "waiting" | "still-storing" = "still-storing";
  let reply!: (response?: Response) => void;
  t.mock.method(toast, "error", (message: string) => errors.push(message));
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (url.endsWith("/input")) {
      const { body } = init;
      assert.ok(typeof body === "string");
      posts.push(JSON.parse(body) as Post);
      return new Promise<Response>((resolve, reject) => {
        reply = (response) =>
          response ? resolve(response) : reject(new Error("lost"));
      });
    }
    if (url.startsWith("/api/queue/")) {
      if (receipt === "waiting")
        return Promise.resolve(Response.json({ state: receipt }));
      const missing = receipt === "missing";
      return Promise.resolve(
        Response.json(
          { error: missing ? "row-gone" : receipt },
          { status: missing ? 404 : 409 },
        ),
      );
    }
    return Promise.resolve(Response.json({ rows: [] }));
  });
  let field!: Props,
    drop!: NonNullable<Props["onDrop"]>,
    names: string[] = [],
    notes: string[] = [],
    disabled = false,
    stop = false,
    send = false;
  function inspect(node: ReactNode) {
    if (typeof node === "string") notes.push(node);
    if (!isValidElement<Props>(node)) return;
    const p = node.props;
    if (p["data-composer"] !== undefined) field = p;
    if (p.onDrop) drop = p.onDrop;
    if (p.attachments) names = p.attachments.map((a) => a.name);
    if (node.type === StopButton) stop = true;
    if (p["aria-label"] === "Send") send = true;
    Children.forEach(p.children, inspect);
  }
  function Probe() {
    const queue = useChatQueue(owner.chatId, sessionId);
    const { chat } = useSessionChat({
      owner,
      sessionId,
      queue,
      shown: false,
      starting: true,
      isLive: () => false,
      closed: disabled
        ? { enabled: false, permission: true, reason: "Question" }
        : null,
      cardOf: () => ({
        id: owner.chatId,
        activeSessionId: sessionId,
        sessionRuntime: "stream",
        state: "working",
      }),
      meters: { costUsd: null, panePercent: null, budget: null },
      onRestore: () => undefined,
      sendFailureText: chatSendFailureCopy,
      account: {
        id: undefined,
        pendingId: undefined,
        moving: false,
        move: () => Promise.resolve({ ok: true, outcome: "same" }),
      },
    });
    notes = [];
    names = [];
    stop = false;
    send = false;
    inspect(
      ChatComposer({
        state: chat.composer,
        draftKey: sessionId,
        feedback: chat.sendFeedback,
        onSend: chat.onSend,
        pending: chat.sendPending,
        prompts: [{ id: "old", text: "recalled" }],
        stop: { pending: false, onStop: () => undefined },
      }),
    );
    return null;
  }
  const render = () =>
    root.render(
      createElement(QueryClientProvider, { client }, createElement(Probe)),
    );
  const mount = async () => {
    await act(async () => {
      await Promise.resolve();
      render();
    });
  };
  const leave = async () => {
    await act(async () => {
      await Promise.resolve();
      root.render(null);
    });
  };
  function reload() {
    client.clear();
    client = createClient();
    Object.assign(globalThis, { window: newWindow() });
  }
  const press = async (key: string) => {
    await act(async () => {
      await Promise.resolve();
      field.onKeyDown({
        key,
        nativeEvent: { key },
        currentTarget: {
          value: field.value,
          selectionStart: 0,
          selectionEnd: 0,
        },
        preventDefault: () => undefined,
      });
    });
  };
  const respond = async (response?: Response) => {
    await act(async () => {
      await Promise.resolve();
      reply(response);
    });
  };
  const poll = async () => {
    await act(async () => {
      await client.refetchQueries({ queryKey: ["draft-receipt", posts[0].id] });
    });
  };
  for (const row of ["text", "file", "recall"] as const) {
    const text = row === "recall" ? "recalled" : "hello";
    const draft = row === "recall" ? "unfinished" : "";
    const files = row === "file" ? ["a.txt"] : [];
    for (const column of [...columns, ...(row === "file" ? conflicts : [])]) {
      const label =
        row + " / " + (typeof column === "object" ? column.error : column);
      storage.clear();
      posts.length = 0;
      errors.length = 0;
      disabled = false;
      receipt = "still-storing";
      reload();
      await mount();
      act(() => field.onChange({ target: { value: draft || text } }));
      if (row === "recall") await press("ArrowUp");
      if (row === "file")
        await act(async () => {
          await Promise.resolve();
          drop({
            dataTransfer: {
              types: ["Files"],
              files: [new File(["a"], "a.txt", { type: "text/plain" })],
            },
            preventDefault: () => undefined,
          });
        });
      await press("Enter");
      const id = posts[0]?.id;
      assert.ok(id, label);
      const original = {
        id,
        text,
        ...(files.length
          ? { attachments: [{ name: "a.txt", data: "YQ==" }] }
          : {}),
      };
      function check(
        event: string,
        count: number,
        value: string,
        attached: string[],
        locked: boolean,
      ) {
        const cell = label + " / " + event;
        assert.deepEqual(
          posts,
          Array.from({ length: count }, () => original),
          cell,
        );
        assert.deepEqual(
          [field.value, names, field.readOnly],
          [value, attached, locked],
          cell,
        );
        if (locked) assert.ok(stop && send, cell);
      }
      check("send", 1, text, files, false);
      if (typeof column === "object") {
        const { error, message, shown } = column;
        await respond(Response.json({ error, message }, { status: 409 }));
        const locked = error === "still-storing";
        check("409", 1, text, files, locked);
        assert.equal(storage.has(key), locked, label);
        assert.match(notes.join(" "), shown, label);
        assert.deepEqual(errors, [], label);
      } else if (column === "leave") {
        await leave();
        receipt = "missing";
        await mount();
        check("open POST", 1, text, [], true);
        await press("Enter");
        check("missing before storage", 1, text, [], true);
        disabled = true;
        await mount();
        await respond(Response.json({ result: "waiting" }));
        receipt = "waiting";
        await poll();
        assert.ok(storage.has(key), label);
        await leave();
        reload();
        await mount();
        assert.ok(storage.has(key), label);
        disabled = false;
        await mount();
        check("consumed after question", 1, draft, [], false);
        assert.equal(storage.has(key), false, label);
        assert.doesNotMatch(notes.join(" "), /Attach them again/, label);
      } else if (
        column === "gone-413" ||
        column === "gone-stored" ||
        column === "gone-lost"
      ) {
        await leave();
        const stored = column === "gone-stored";
        receipt = stored ? "waiting" : "missing";
        await respond(
          column === "gone-413"
            ? Response.json({ error: "too-large" }, { status: 413 })
            : stored
              ? Response.json({ result: "waiting" })
              : undefined,
        );
        await mount();
        await poll();
        check(
          "answer after leave",
          1,
          stored ? draft : draft ? text + "\n" + draft : text,
          column === "gone-413" ? files : [],
          false,
        );
        assert.equal(
          notes.join(" ").includes("Attach them again"),
          row === "file" && column === "gone-lost",
          label,
        );
      } else {
        const typed = column === "typed-413" || column === "typed-stored";
        if (typed) act(() => field.onChange({ target: { value: "next" } }));
        await respond();
        check("lost", 1, text, files, true);
        if (
          column === "resend-gone-stored" ||
          column === "resend-gone-413" ||
          column === "resend-409-gone-stored"
        ) {
          await press("Enter");
          if (column === "resend-409-gone-stored")
            await respond(
              Response.json({ error: "still-storing" }, { status: 409 }),
            );
          await leave();
          const stored = column !== "resend-gone-413";
          receipt = stored ? "waiting" : "missing";
          if (column !== "resend-409-gone-stored")
            await respond(
              stored
                ? Response.json({ result: "waiting" })
                : Response.json({ error: "too-large" }, { status: 413 }),
            );
          await mount();
          await poll();
          check(
            "resend then leave",
            2,
            stored ? draft : draft ? text + "\n" + draft : text,
            stored ? [] : files,
            false,
          );
        } else if (column === "reload") {
          await leave();
          reload();
          await mount();
          check("receipt pending", 1, text, [], true);
          receipt = "missing";
          await poll();
          check("not stored", 1, draft ? text + "\n" + draft : text, [], false);
          assert.equal(
            notes.join(" ").includes("Attach them again"),
            row === "file",
            label,
          );
          if (row === "file") {
            act(() =>
              field.onChange({ target: { value: "different message" } }),
            );
            await press("Enter");
            await respond(
              Response.json(
                { error: "too-large", reason: "Size limit" },
                { status: 413 },
              ),
            );
            assert.equal(posts.length, 2, label);
            assert.notEqual(posts[1].id, id, label);
            assert.equal(posts[1].text, "different message", label);
            assert.equal(field.value, "different message", label);
            assert.match(notes.join(" "), /Size limit/, label);
            assert.doesNotMatch(notes.join(" "), /Attach them again/, label);
          }
        } else {
          await press("Enter");
          const status =
            typeof column === "number"
              ? column
              : column === "typed-413"
                ? 413
                : column === "typed-stored"
                  ? 200
                  : column === "still-storing"
                    ? 409
                    : 200;
          const body =
            status === 200
              ? { result: column === "removed" ? column : "waiting" }
              : {
                  error: column === "still-storing" ? column : "failed",
                  reason: "Reason " + column,
                };
          await respond(Response.json(body, { status }));
          const stored = column === "stored" || column === "typed-stored",
            final = [400, 404, 413].includes(status) || column === 409;
          const locked = !stored && !final && column !== "removed";
          check(
            "retry answer",
            2,
            typed ? (stored ? "next" : text + "\nnext") : stored ? draft : text,
            stored ? [] : files,
            locked,
          );
          assert.equal(storage.has(key), locked, label);
          if (final)
            assert.ok(notes.join(" ").includes("Reason " + column), label);
          if (locked)
            assert.match(
              notes.join(" "),
              /Press Send to try the same message again/,
              label,
            );
          if (column === "still-storing") assert.deepEqual(errors, [], label);
        }
      }
      await leave();
    }
  }
});
