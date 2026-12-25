import { withPendingSend } from "../../../shared/chat-groups.js";
import { queuePictures } from "../../../shared/chat-queue.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  act,
  Children,
  createElement,
  isValidElement,
  useLayoutEffect,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { SESSION_STATES } from "../../../shared/session-states.js";
import type { SessionChatStream } from "../../../shared/stream-chat.js";
import type { StreamRequest } from "../../../shared/stream-session.js";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { ChatComposer } from "./ChatComposer.js";
import { ChatMessageList } from "./ChatMessageList.js";
import { SessionChat } from "./SessionChat.js";

function renderChat(
  stream?: SessionChatStream,
  events: ChatEvent[] = [],
  showMove = false,
  overrides: Partial<Parameters<typeof SessionChat>[0]> = {},
) {
  return renderToStaticMarkup(
    createElement(SessionChat, {
      load: "success",
      found: true,
      events: [{ id: "u", seq: 1, type: "user", text: "Hello" }, ...events],
      hasOlder: false,
      loadingOlder: false,
      formatNote: null,
      status: SESSION_STATES.needs_input,
      activityStatus: null,
      composer: { enabled: true },
      sendPending: false,
      sendFeedback: null,
      onLoadOlder: () => undefined,
      onRetry: () => undefined,
      onSend: () => Promise.resolve(true),
      live: true,
      move: showMove
        ? {
            pending: false,
            error: null,
            offerWhenIdle: false,
            queued: false,
            onMove: () => undefined,
          }
        : null,
      notes: showMove ? "Session note" : null,
      stream,
      ...overrides,
    }),
  );
}

test("hiding the activity label keeps the composer status", () => {
  const html = renderChat();
  assert.match(html, /role="log"/);
  assert.doesNotMatch(html, /Needs input[\s\S]*<textarea/);
  assert.match(html, /<textarea[\s\S]*Needs input/);
});

const emptyStream: SessionChatStream = {
  requests: [],
  answering: null,
  answerError: null,
  answerInTerminal: null,
  onAnswer: () => undefined,
  notice: null,
  stop: null,
  hint: null,
  terminalAction: null,
  terminalPending: false,
  terminalError: null,
  onTerminalAction: () => undefined,
};

test("an answer error stays visible when the next poll removes the request", () => {
  const html = renderChat({
    ...emptyStream,
    answerError: { requestId: "gone", text: "Answered elsewhere" },
  });
  assert.match(html, /role="alert"[^>]*>Answered elsewhere/);
  assert.doesNotMatch(html, /data-request-panel/);
});

test("permission panels fall back to the session label", () => {
  const html = renderChat(
    {
      ...emptyStream,
      requests: [
        {
          id: "permission",
          kind: "permission",
          toolName: "Edit",
          summary: "Update the fixture",
          input: "",
          canAllowSession: false,
          at: "t",
        },
      ],
    },
    [],
    false,
    { agentLabel: "Codex" },
  );
  assert.match(html, /Codex asks for permission/);
  assert.doesNotMatch(html, /Claude/);
});

test("the single request slot shows the first item of a mixed queue", () => {
  const titles = {
    permission: "asks for permission",
    question: "asks a question",
    plan: "proposes a plan",
  };
  for (const kind of ["permission", "question", "plan"] as const) {
    const first: StreamRequest = {
      id: "first",
      kind,
      agent: "Assistant",
      toolName: "Tool",
      summary: "Check files",
      input: "ls",
      options:
        kind === "permission"
          ? [
              {
                id: "allow_once",
                kind: "allow",
                scope: "once",
                label: "Allow once",
              },
              { id: "deny", kind: "deny", scope: "once", label: "Deny" },
            ]
          : undefined,
      canAllowSession: false,
      at: "t",
      questions: [
        { question: "Which files?", options: ["All"], multiSelect: false },
      ],
    };
    const html = renderChat({
      ...emptyStream,
      stop: { pending: false, onStop: () => undefined },
      requests: [
        first,
        {
          ...first,
          id: "second",
          kind: kind === "permission" ? "plan" : "permission",
          agent: "Next",
        },
      ],
    });
    assert.equal(html.match(/data-request-panel/g)?.length, 1);
    assert.ok(html.includes(`Assistant ${titles[kind]}`));
    assert.match(html, /1 more waiting/);
    assert.match(html, /aria-label="Stop"/);
    if (kind === "permission") assert.match(html, /Allow once[\s\S]*Deny/);
    assert.doesNotMatch(
      html,
      /Esc to stop|aria-keyshortcuts="Escape"|autofocus/i,
    );
    assert.doesNotMatch(html, /Next (asks|proposes)/);
  }
});

test("a denied command shows its reason and leaves the turn open", () => {
  const html = renderChat(emptyStream, [
    {
      id: "tool",
      seq: 2,
      type: "tool",
      name: "Bash",
      summary: "git restore src/widgets",
      detail: { kind: "bash", command: "git restore src/widgets" },
      result: {
        isError: true,
        truncated: false,
        decision: "deny",
        text: "Review the diff first.",
      },
    },
  ]);
  assert.match(html, />Denied</);
  assert.match(html, /Review the diff first/);
  assert.doesNotMatch(html, /data-request-panel|turn stopped|interrupted/i);
});

test("the dock places agents between a question and the input", () => {
  const html = renderChat(
    {
      ...emptyStream,
      requests: [
        {
          id: "q",
          kind: "question",
          agent: "Assistant",
          toolName: "Ask",
          summary: "Choose",
          input: "",
          canAllowSession: false,
          at: "t",
          questions: [
            { question: "Which files?", options: [], multiSelect: false },
          ],
        },
      ],
    },
    [
      {
        id: "a",
        seq: 2,
        type: "tool",
        name: "Agent",
        summary: "Review",
        detail: { kind: "task", description: "Review", prompt: "Read" },
      },
    ],
    true,
  );
  const start = html.indexOf("<div data-request-open");
  assert.ok(start >= 0);
  let depth = 0;
  let dock = "";
  for (const tag of html.slice(start).matchAll(/<\/?div\b[^>]*>/g)) {
    depth += tag[0].startsWith("</") ? -1 : 1;
    if (depth === 0) {
      dock = html.slice(start, start + tag.index);
      break;
    }
  }
  assert.match(dock, /^<div[^>]*flex-col/);
  assert.ok(
    /data-request-panel[\s\S]*Which files\?[\s\S]*Switch to chat view[\s\S]*Session note[\s\S]*1 subagent · 1 working[\s\S]*<textarea/.test(
      dock,
    ),
  );
});

function emptyChat(
  agentLabel?: string,
  working = false,
  load: "pending" | "success" = "success",
  text = "",
) {
  const session = { sessionId: "s", agentLabel };
  return renderToStaticMarkup(
    createElement(SessionChat, {
      ...session,
      working,
      load,
      found: false,
      events: text
        ? [{ type: "assistant", id: "answer", seq: 1, text, partial: true }]
        : [],
      hasOlder: false,
      loadingOlder: false,
      formatNote: null,
      status: null,
      composer: { enabled: true },
      sendPending: false,
      sendFeedback: null,
      onLoadOlder: () => undefined,
      onRetry: () => undefined,
      onSend: () => Promise.resolve(true),
      live: true,
    }),
  );
}
test("The empty chat names Claude", () => {
  assert.ok(
    emptyChat("Claude").includes(
      ">Messages show here once Claude writes its transcript.<",
    ),
  );
});

test("The empty chat uses the session label", () => {
  assert.ok(
    emptyChat("Helper").includes(
      ">Messages show here once Helper writes its transcript.<",
    ),
  );
});

test("The empty chat uses Claude for a session with no label", () => {
  assert.ok(
    emptyChat().includes(
      ">Messages show here once Claude writes its transcript.<",
    ),
  );
});

for (const load of ["pending", "success"] as const) {
  test(`the first turn shows one working line with a ${load} transcript`, () => {
    const html = emptyChat("Helper", true, load);
    assert.equal(html.match(/Working…/g)?.length ?? 0, 1);
    assert.match(html, /motion-safe:animate-activity-spin/);
    assert.doesNotMatch(emptyChat("Helper", false, load), /Working…/);
  });
}

test("a stopped first answer remains visible without a transcript", () => {
  const html = emptyChat("Helper", false, "success", "**Partial** answer");
  assert.match(html, /<strong>Partial<\/strong> answer/);
  assert.doesNotMatch(html, /Messages show here/);
});

test("a late send refusal remains visible when the next session blocks input", () => {
  const text = "This card changed session. Your text was not sent.";
  for (const notice of [null, "Session paused"]) {
    const html = renderChat(undefined, [], false, {
      notice,
      composer: { enabled: false, reason: "Paused", permission: false },
      sendFeedback: { text, error: true },
    });
    assert.ok(html.includes(text));
  }
});

test("an unrelated send error stays hidden when the composer is disabled or replaced", () => {
  const text = "Another message is still being typed. Try again in a moment.";
  for (const notice of [null, "Session paused"]) {
    const html = renderChat(undefined, [], false, {
      notice,
      composer:
        notice === null
          ? { enabled: false, reason: "Paused", permission: false }
          : { enabled: true },
      sendFeedback: { text, error: true },
    });
    assert.ok(!html.includes(text));
  }
});

test("a refused steer is announced once in the composer", () => {
  const text = "The turn cannot take a message. Your draft is still here.";
  const html = renderChat(emptyStream, [], false, {
    composer: { enabled: true, canSteer: true },
    preset: { text: "Check this" },
    stop: { pending: false, onStop() {} },
    sendFeedback: { text, error: true },
  });
  assert.equal(html.split(text).length, 2);
  assert.match(html, /role="alert"[^>]*>The turn cannot take a message/);
});

test("only a steerable running draft shows both actions", () => {
  const stop = { pending: false, onStop() {} };
  const draft = { preset: { text: "Check this" }, stop };
  const composer = { enabled: true as const, canSteer: true };
  const render = (pending: boolean) =>
    renderChat(emptyStream, [], false, {
      ...draft,
      composer,
      agentLabel: "Helper",
      stop: { ...stop, pending },
    });
  assert.match(render(false), /aria-label="Steer message"/);
  assert.match(renderChat(emptyStream), /aria-label="Send"/);
  assert.match(render(false), /steer Helper.*click.*Enter.*queue/);
  assert.doesNotMatch(render(true), /aria-label="(?:Send|Steer message)"/);
  assert.doesNotMatch(
    renderChat(emptyStream, [], false, draft),
    /steer|aria-label="Send"/i,
  );
  assert.doesNotMatch(
    renderChat(emptyStream, [], false, { composer, stop }),
    /aria-label="(?:Send|Steer message)"/,
  );
});

test("chat, card and review timelines render image-only history through the selected session", () => {
  const attachment = {
    id: "image",
    name: "one.webp",
    kind: "image" as const,
    mime: "image/webp",
    size: 12,
  };
  for (const sessionId of ["chat:one", "card-session", "review:one"]) {
    const html = renderChat(undefined, [], false, {
      sessionId,
      events: [
        {
          type: "user",
          id: "sent",
          seq: 0,
          text: "",
          attachments: [attachment],
        },
      ],
    });
    assert.equal(html.match(/<img /g)?.length, 1);
    assert.ok(
      html.includes(
        "/api/chat-attachments/" + encodeURIComponent(sessionId) + "/image",
      ),
    );
    assert.doesNotMatch(html, /\[image\]|Attached files:/);
  }
});

test("sending a file through the working composer keeps Copy answer hidden during upload", async (t) => {
  const document = Object.assign(new EventTarget(), { body: {} });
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
  t.after(async () => {
    await act(() => {
      root.unmount();
      return Promise.resolve();
    });
    for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"])
      Reflect.deleteProperty(globalThis, key);
  });

  function find<P>(
    node: ReactNode,
    matches: (element: ReactElement<P>) => boolean,
  ): ReactElement<P> | undefined {
    for (const child of Children.toArray(node)) {
      if (!isValidElement<P & { children?: ReactNode }>(child)) continue;
      if (matches(child)) return child;
      const found = find(child.props.children, matches);
      if (found) return found;
    }
  }

  type Drop = (event: {
    dataTransfer: { types: string[]; files: File[] };
    preventDefault: () => void;
  }) => void;
  type Click = (event: { ctrlKey: boolean; metaKey: boolean }) => void;
  const view: { list?: ReactElement; drop?: Drop; click?: Click } = {};
  const upload: { names?: string[]; finish?: () => void } = {};
  const props: ComponentProps<typeof SessionChat> = {
    load: "success",
    found: true,
    events: [
      { id: "u", seq: 1, type: "user", text: "Start" },
      { id: "a", seq: 2, type: "assistant", text: "Checking" },
    ],
    hasOlder: false,
    loadingOlder: false,
    formatNote: null,
    status: null,
    composer: { enabled: true },
    working: true,
    live: true,
    sendPending: false,
    sendFeedback: null,
    onLoadOlder: () => undefined,
    onRetry: () => undefined,
    onSend: (_, files) => {
      upload.names = files.map((file) => file.name);
      return new Promise<boolean>((resolve) => {
        upload.finish = () => resolve(true);
      });
    },
  };
  function Probe() {
    const chat = SessionChat(props);
    const list = find(chat, (el) => el.type === ChatMessageList);
    const composer = find<ComponentProps<typeof ChatComposer>>(
      chat,
      (el) => el.type === ChatComposer,
    );
    assert.ok(composer);
    const controls = ChatComposer(composer.props);
    const target = find<{ onDrop?: Drop }>(controls, (el) => !!el.props.onDrop);
    const button = find<{ "aria-label"?: string; onClick: Click }>(
      controls,
      (el) => el.props["aria-label"] === "Send",
    );
    useLayoutEffect(() => {
      view.list = list;
      view.drop = target?.props.onDrop;
      view.click = button?.props.onClick;
    });
    return null;
  }
  await act(() => {
    root.render(createElement(Probe));
    return Promise.resolve();
  });
  await act(async () => {
    assert.ok(view.drop);
    view.drop({
      dataTransfer: {
        types: ["Files"],
        files: [new File(["test"], "note.txt", { type: "text/plain" })],
      },
      preventDefault: () => undefined,
    });
    await Promise.resolve();
  });
  await act(() => {
    assert.ok(view.click);
    view.click({ ctrlKey: false, metaKey: false });
    return Promise.resolve();
  });
  assert.deepEqual(upload.names, ["note.txt"]);
  assert.ok(upload.finish);
  assert.ok(view.list);
  const html = renderToStaticMarkup(view.list);
  assert.match(html, /Checking.*data-event-id="pending-send"/s);
  assert.doesNotMatch(html, /aria-label="Copy answer"/);
  await act(() => {
    upload.finish?.();
    return Promise.resolve();
  });
});

test("a pending upload keeps the running answer uncopyable until the turn ends", () => {
  const history: ChatEvent[] = [
    { id: "first", seq: 2, type: "assistant", text: "Finished" },
    { id: "next", seq: 3, type: "user", text: "Continue" },
    { id: "current", seq: 4, type: "assistant", text: "Checking" },
  ];
  const pending = {
    text: "Check this too",
    after: 4,
    midTurn: true,
    attachments: queuePictures([{ name: "one.gif", data: "R0lGODlh" }]),
  };
  const events = withPendingSend(history, pending);
  for (const state of [{ working: true }, { requestOpen: true }]) {
    const html = renderChat(undefined, events, false, state);
    assert.match(html, /Checking.*Check this too/s);
    assert.equal(html.match(/aria-label="Copy answer"/g)?.length, 1);
    assert.match(html, /Finished.*aria-label="Copy answer".*Checking/s);
  }
  const idle = renderChat(undefined, events);
  assert.equal(idle.match(/aria-label="Copy answer"/g)?.length, 2);
});

test("the first pending image has its composer preview before history arrives", () => {
  const src = "data:image/gif;base64,R0lGODlh";
  const html = renderChat(undefined, [], false, {
    sessionId: "chat:one",
    firstPreviews: { "pending-0": src },
    events: [
      {
        id: "pending-send",
        seq: 1,
        type: "user",
        text: "",
        attachments: [
          {
            id: "pending-0",
            name: "one.gif",
            kind: "image",
            mime: "image/gif",
            size: 6,
          },
        ],
      },
    ],
  });
  assert.ok(html.includes('src="' + src + '"'));
  assert.doesNotMatch(html, /chat-attachments\//);
});

test("queued pictures keep separate previews when their pending ids match", () => {
  const html = renderChat(undefined, [], false, {
    sessionId: "chat:one",
    events: ["R0lGODlh", "R0lGODdh"].map((data, seq) => ({
      id: "queue-" + seq,
      seq,
      type: "user",
      text: "",
      attachments: queuePictures([{ name: "one.gif", data }]),
    })),
  });
  assert.ok(html.includes("data:image/gif;base64,R0lGODlh"));
  assert.ok(html.includes("data:image/gif;base64,R0lGODdh"));
});
