import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  act,
  Children,
  Fragment,
  createElement,
  isValidElement,
  useLayoutEffect,
  type ReactNode,
  type ComponentProps,
  type RefObject,
} from "react";
import { createRoot } from "react-dom/client";
import { ChatRequestCard } from "./ChatRequestCard.js";
import {
  advance,
  back,
  EMPTY_DRAFT,
  OTHER_FILES_REFUSAL,
  pickOption,
  type QuestionDraft,
} from "../../../shared/question-steps.js";
import type { SessionChatStream } from "../../../shared/stream-chat.js";
import type { StreamRequest } from "../../../shared/stream-session.js";
import { restoreDraft, unsentPreset } from "./composer-draft.js";
import { SessionChat } from "./SessionChat.js";
import { ComposerAttachmentStrip } from "./ComposerAttachments.js";
import { StashMenu } from "./StashMenu.js";
import { ChatComposer } from "./ChatComposer.js";

type SessionOptions = {
  requests?: StreamRequest[];
  panel?: boolean;
  id?: string;
  questions?: StreamRequest["questions"];
  terminal?: "held" | "readOnly";
  disabled?: boolean;
  sending?: boolean;
  failed?: string;
  pending?: string;
  kind?: StreamRequest["kind"];
};

type Input = {
  "data-hidden-prompt"?: string;
  "data-replaced-answer"?: string;
  "data-has-attachments"?: boolean;
  "aria-expanded"?: boolean;
  disabled: boolean;
  onPaste: (event: {
    clipboardData: { files: File[]; types: string[]; getData: () => string };
    preventDefault: () => void;
  }) => void;
  value: string;
  ref: RefObject<HTMLTextAreaElement | null>;
  onChange: (event: { target: { value: string } }) => void;
  onKeyDown: (event: {
    key: string;
    repeat: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    nativeEvent: { key: string };
    currentTarget: HTMLTextAreaElement;
    preventDefault: () => void;
  }) => void;
};

function inputOf(node: ReactNode): Input | undefined {
  if (!isValidElement<{ children?: ReactNode; "data-composer"?: string }>(node))
    return;
  if (node.props["data-composer"] !== undefined) return node.props as Input;
  let input: Input | undefined;
  Children.forEach(node.props.children, (child) => {
    input ??= inputOf(child);
  });
  return input;
}

function sendBusy(node: ReactNode): boolean {
  if (
    !isValidElement<{
      children?: ReactNode;
      "aria-label"?: string;
      "aria-busy"?: boolean;
      disabled?: boolean;
      sending?: boolean;
    }>(node)
  )
    return false;
  if (node.props["aria-label"] === "Send")
    return !!node.props.disabled && !!node.props["aria-busy"];
  return Children.toArray(node.props.children).some(sendBusy);
}

function fakeElement(tag: string, role?: string, child?: object) {
  return {
    closest(selector: string): object | null {
      const selectors = selector.split(/,\s*/);
      return selectors.includes(tag) ||
        (role && selectors.includes(`[role="${role}"]`))
        ? this
        : null;
    },
    contains(element: object) {
      return element === this || element === child;
    },
  };
}

/** Mount the composer logic and attach its textarea ref before the focus and Stop effects run. */
function composer(
  t: TestContext,
  parked = false,
  sessionId = crypto.randomUUID(),
) {
  const storage = new Map<string, string>();
  const fake = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  };

  let resolve!: (ok: boolean) => void;
  let reject!: (error: Error) => void;
  const response = new Promise<boolean>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  const document = Object.assign(new EventTarget(), {
    body: fakeElement("body"),
    activeElement: null as ReturnType<typeof fakeElement> | null,
  });
  const makeWindow = () =>
    Object.assign(new EventTarget(), {
      document,
      sessionStorage: fake,
      localStorage: fake,
      HTMLIFrameElement: class {},
    });
  let window = makeWindow();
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
    Object.assign(globalThis, {
      window,
      document,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    act(() => root.unmount());

    for (const name of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"])
      Reflect.deleteProperty(globalThis, name);
  });
  const sent: string[] = [];
  const uploaded: string[][] = [];
  const props: ComponentProps<typeof ChatComposer> = {
    state: { enabled: true, parkedNotice: parked ? "parked" : undefined },
    draftKey: sessionId,
    pending: false,
    feedback: null,
    prompts: [{ text: "P", id: "1" }],
    onSend: (text, files) => {
      uploaded.push(files.map((file) => file.name));
      sent.push(text);
      return response;
    },
  };
  let feedback: typeof props.feedback = null;
  let focusCalls = 0;
  let menu: ComponentProps<typeof StashMenu> | undefined;
  let visibleFiles = 0;
  let removeFile: () => void;
  let dropFiles!: (event: {
    dataTransfer: { types: string[]; files: File[] };
    preventDefault: () => void;
  }) => void;
  let draftPresent = false;
  const onDraftChange = (present: boolean) => {
    draftPresent = present;
  };
  let panelSend!: () => void;
  let panelDraft = EMPTY_DRAFT;
  let previousStep!: () => void;
  let sendPrompt!: typeof props.onSend;
  let pick!: (option: string) => void;
  const box = {
    ...fakeElement("textarea"),
    hasAttribute(name: string) {
      return (
        (name === "data-hidden-prompt" || name === "data-replaced-answer") &&
        input[name] !== undefined
      );
    },
    value: "",
    selectionStart: 0,
    selectionEnd: 0,
    focus() {
      focusCalls++;
      document.activeElement = this;
    },
    setSelectionRange(start: number, end: number) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
  };
  let input!: Input;
  let alerts: string[] = [];
  let busy = false;
  function Probe(inputProps: typeof props) {
    const tree = ChatComposer(inputProps);
    menu = undefined;
    alerts = [];
    function inspect(node: ReactNode) {
      if (
        isValidElement<{ role?: string; children?: ReactNode }>(node) &&
        node.props.role === "alert" &&
        typeof node.props.children === "string"
      )
        alerts.push(node.props.children);
      if (
        isValidElement<ComponentProps<typeof StashMenu>>(node) &&
        node.type === StashMenu
      )
        menu = node.props;
      if (
        !isValidElement<
          ComponentProps<typeof ComposerAttachmentStrip> & {
            children?: ReactNode;
            onDrop?: typeof dropFiles;
          }
        >(node)
      )
        return;
      if (node.type === ComposerAttachmentStrip) {
        visibleFiles = node.props.attachments.length;
        removeFile = () => node.props.onRemove(node.props.attachments[0].id);
      }
      if (node.props.onDrop) dropFiles = node.props.onDrop;
      Children.forEach(node.props.children, inspect);
    }
    inspect(tree);
    const field = inputOf(tree);
    busy = sendBusy(tree);
    assert.ok(field);
    useLayoutEffect(() => {
      sendPrompt = inputProps.onSend;
      feedback = inputProps.feedback;
      input = field;
      box.value = field.value;
      field.ref.current = box as HTMLTextAreaElement;
    });
    return null;
  }
  function render(change: Partial<typeof props> = {}) {
    Object.assign(props, change);
    act(() => root.render(createElement(Probe, props)));
  }
  const panel = {
    ...fakeElement("section"),
    focus() {
      document.activeElement = this;
    },
  };
  function attachPanel(node: ReactNode) {
    assert.ok(isValidElement<{ ref: RefObject<typeof panel | null> }>(node));
    node.props.ref.current = panel;
  }
  function Panel({ request }: { request: StreamRequest }) {
    const tree = ChatRequestCard({
      request,
      pending: false,
      error: null,
      draft: EMPTY_DRAFT,
      waiting: 0,
      onDraft: () => undefined,
      onAnswer: () => undefined,
      onLeave: () => undefined,
    });
    useLayoutEffect(() => attachPanel(tree));
    return null;
  }
  function Session({
    asking,
    options,
  }: {
    asking: boolean;
    options: SessionOptions;
  }) {
    const tree = SessionChat({
      sessionId,
      draftKey: sessionId,
      preset: props.preset,
      load: "success",
      found: true,
      events: [{ type: "user", id: "one", seq: 1, text: "previous" }],
      hasOlder: false,
      loadingOlder: false,
      formatNote: null,
      status: null,
      activityStatus: null,
      composer: options.disabled
        ? { enabled: false, reason: "Disabled", permission: false }
        : props.state,
      sendPending: options.sending ?? false,
      onDraftChange,
      sendFeedback: null,
      onLoadOlder: () => undefined,
      onRetry: () => undefined,
      onSend: props.onSend,
      live: true,
      stream: {
        requests:
          options.requests ??
          (asking
            ? [
                {
                  id: options.id ?? "request",
                  kind: options.kind ?? "question",
                  toolName: "Tool",
                  summary: "Choose",
                  input: "",
                  canAllowSession: false,
                  at: "t",
                  questions: options.questions ?? [
                    {
                      question: "Which files?",
                      options: ["All"],
                      multiSelect: false,
                    },
                  ],
                },
              ]
            : []),
        answering: options.pending ?? null,
        answerError: options.failed
          ? { requestId: options.failed, text: "Refused" }
          : null,
        answerInTerminal: options.terminal
          ? {
              readOnly: options.terminal === "readOnly",
              onOpen: () => undefined,
            }
          : null,
        onAnswer: (_, answer) => {
          answers.push(answer);
        },
        notice: null,
        stop: null,
        hint: null,
        terminalAction: null,
        terminalPending: false,
        terminalError: null,
        onTerminalAction: () => undefined,
      },
    });
    function find(node: ReactNode): ReactNode {
      if (!isValidElement<typeof props & { children?: ReactNode }>(node))
        return null;
      if (
        isValidElement<{
          stream?: SessionChatStream;
          draft: QuestionDraft;
          onDraft?: (draft: QuestionDraft) => void;
        }>(node) &&
        node.props.onDraft
      ) {
        const draft = node.props.draft;
        panelDraft = draft;
        const onDraft = node.props.onDraft;
        const stream = node.props.stream;
        previousStep = () => onDraft(back(draft));
        panelSend = () => {
          const first = stream?.requests[0];
          assert.ok(stream && first);
          const next = advance(draft, first.questions ?? []);
          onDraft(next.draft);
          if (next.answer) stream.onAnswer(first.id, next.answer);
        };
        pick = (option) => {
          const q = (options.requests?.[0]?.questions ?? options.questions)?.at(
            draft.step,
          );
          assert.ok(q);
          onDraft(pickOption(draft, q, option));
        };
      }
      if (node.type === ChatComposer)
        return createElement(Probe, { ...node.props, key: node.key });
      return Children.toArray(node.props.children).map(find).find(Boolean);
    }
    const first = options.requests?.at(0);
    return createElement(
      Fragment,
      null,
      find(tree),
      options.panel && first ? createElement(Panel, { request: first }) : null,
    );
  }
  const answers: unknown[] = [];
  render();
  return {
    answers,
    stash: () => storage.get("dsp.stash"),
    menu: () => menu,
    alerts: () => alerts.join(" "),
    sendKey(mode: string) {
      storage.set("dsp.sendKey", mode);
      act(() => {
        window.dispatchEvent(new Event("storage"));
      });
    },
    openMenu() {
      act(() => menu?.onOpen(true));
    },
    take(remove: boolean) {
      const current = menu;
      assert.ok(current?.entries.length);
      act(() => current.onTake(current.entries[0], remove));
    },
    block: () => {
      window.localStorage = {
        ...fake,
        setItem: () => {
          throw new Error("full");
        },
      };
    },
    panel,
    uploaded,
    panelDraft: () => panelDraft,
    draftPresent: () => draftPresent,
    panelSend() {
      act(() => panelSend());
    },
    back() {
      act(() => previousStep());
    },
    sendPrompt: () => sendPrompt("ordinary", []),
    pick(option: string) {
      act(() => pick(option));
    },
    visibleFiles: () => visibleFiles,
    removeFile: () => act(() => removeFile()),
    dropFile() {
      act(() =>
        dropFiles({
          dataTransfer: {
            types: ["Files"],
            files: [new File(["data"], "note.txt")],
          },
          preventDefault() {},
        }),
      );
    },
    field: () => input,
    focusCalls: () => focusCalls,
    feedback: () => feedback,
    async paste(file = new File(["data"], "note.txt")) {
      await act(async () => {
        input.onPaste({
          clipboardData: {
            files: [file],
            types: ["Files"],
            getData: () => "",
          },
          preventDefault() {},
        });
        await Promise.resolve();
      });
    },
    session(
      asking: boolean,
      preset: typeof props.preset = null,
      options: SessionOptions = {},
    ) {
      props.preset = preset;
      act(() => root.render(createElement(Session, { asking, options })));
    },
    box,
    document,
    sent,
    render,
    type(value: string) {
      act(() => input.onChange({ target: { value } }));
    },
    busy: () => busy,
    leave() {
      act(() => root.render(null));
    },
    reload() {
      window = makeWindow();
      Object.assign(globalThis, { window });
      this.remount();
    },
    otherTab() {
      const other = composer(t, false, sessionId);
      assert.ok(!other.busy(), "independent tab");
      other.type("B");
      check(other, "B/B", "second tab");
      Object.assign(globalThis, { window, document });
    },
    stored: () => storage.get("dsp.draft." + props.draftKey) ?? "",
    stop(text = "R") {
      const id = props.draftKey;
      assert.ok(id);
      return () => act(() => restoreDraft(id, text));
    },
    remount(preset: typeof props.preset = null) {
      act(() => root.render(null));
      render({ preset, restore: null });
    },
    async finish(ok: boolean | "reject") {
      await act(() => {
        if (ok === "reject") reject(new Error());
        else resolve(ok);
        return Promise.resolve();
      });
    },
    async key(key: string, handler = input.onKeyDown, repeat = false) {
      let prevented = false;
      const at = key === "ArrowUp" ? 0 : box.value.length;
      box.setSelectionRange(at, at);
      await act(() => {
        handler({
          key,
          repeat,
          ctrlKey: key === "s",
          metaKey: key === "s",
          nativeEvent: { key },
          currentTarget: box as HTMLTextAreaElement,
          preventDefault() {
            prevented = true;
          },
        });
        return Promise.resolve();
      });
      return prevented;
    },
  };
}

/** Each pair gives the visible lines and the stored lines, in that order. */
const rows = [
  ["Empty", "/", "T/T", "/", "/", "V/", "R/R"],
  ["Typed", "D/D", "T/T", "/", "D/D", "D/D", "RD/RD"],
  ["Untouched preset", "N/", "T/T", "/", "N/", "V/", "RN/R"],
  ["Stop text", "R/R", "T/T", "/", "R/R", "R/R", "SR/SR"],
  ["Mixed", "RD/RD", "T/T", "/", "RD/RD", "RD/RD", "SRD/SRD"],
  ["Recall over typed", "P/D", "T/T", "D/D", "PD/D", "D/D", "RD/RD"],
  ["Recall over empty", "P/", "T/T", "/", "P/", "V/", "R/R"],
  ["Recall over preset", "P/", "T/T", "N/", "PN/", "V/", "RN/R"],
  ["Recall over Stop", "P/R", "T/T", "R/R", "PR/R", "R/R", "SR/SR"],
  ["Recall over mixed", "P/RD", "T/T", "RD/RD", "PRD/RD", "RD/RD", "SRD/SRD"],
  ["Sent", "/D", "T/DT", "/", "D/D", "V/D", "R/DR"],
  ["Sent with preset", "N/D", "T/DT", "N/", "DN/D", "V/D", "RN/DR"],
  ["Sent with Stop", "R/DR", "T/DT", "R/R", "DR/DR", "R/DR", "SR/DSR"],
  ["Typed after send", "T/DT", "B/DB", "T/T", "DT/DT", "T/DT", "RT/DRT"],
  [
    "Stop after typing",
    "RT/DRT",
    "B/DB",
    "RT/RT",
    "DRT/DRT",
    "RT/DRT",
    "SRT/DSRT",
  ],
  ["Sent recall", "/", "T/T", "/", "P/", "V/", "R/R"],
  ["Sent recall with preset", "N/", "T/T", "N/", "PN/", "V/", "RN/R"],
  ["Sent recall with Stop", "R/R", "T/T", "R/R", "PR/R", "R/R", "SR/SR"],
  ["Sent recall over typed", "D/D", "T/T", "D/D", "PD/D", "D/D", "RD/RD"],
  [
    "Sent recall over mixed",
    "RD/RD",
    "T/T",
    "RD/RD",
    "PRD/RD",
    "RD/RD",
    "SRD/SRD",
  ],
  ["Parked typed", "D/D", "T/T", "/", "D/D", "D/D", "RD/RD"],
  ["Parked preset", "N/", "T/T", "/", "N/", "V/", "RN/R"],
  ["Parked Stop", "R/R", "T/T", "/", "R/R", "R/R", "SR/SR"],
  ["Remounted", "DT/DT", "B/B", "T/T", "DT/DT", "DT/DT", "RDT/RDT"],
  [
    "Remounted with Stop",
    "RDT/RDT",
    "B/B",
    "RDT/RT",
    "RDT/RDT",
    "RDT/RDT",
    "SRDT/SRDT",
  ],
  ["Restored", "D/D", "T/T", "/", "D/D", "VD/D", "RD/RD"],
];
type Composer = ReturnType<typeof composer>;
async function prepare(c: Composer, row: number) {
  if (rows[row - 1][1].includes("D")) c.type("D");
  if ([3, 8, 22].includes(row)) c.render({ preset: { text: "N" } });
  if ([4, 5, 9, 10, 20, 23].includes(row))
    c.render({ restore: { id: 1, text: "R" } });
  if ((row >= 6 && row <= 10) || (row >= 16 && row <= 20))
    await c.key("ArrowUp");
  if (row >= 11 && row <= 25) await c.key("Enter");
  if (row === 12 || row === 17) c.render({ preset: { text: "N" } });
  if ([14, 15, 24, 25].includes(row)) c.type("T");
  if (row >= 24) c.remount();
  if ([13, 15, 18, 25].includes(row))
    c.render({ restore: { id: 1, text: "R" } });
}
function check(c: Composer, pair: string, event: string) {
  const [box, store] = pair.split("/");
  assert.ok(c.box.value === box.split("").join("\n"), event + " box");
  assert.ok(c.stored() === store.split("").join("\n"), event + " store");
}
rows.forEach(([name, start, type, accepted, refused, preset, stop], index) => {
  const row = index + 1;
  test(row + " " + name, async (t) => {
    const stored = start.split("/")[1];
    const restored = stored + "/" + stored;
    if (row === 24 || row === 25) {
      const c = composer(t);
      await prepare(c, 11);
      c.remount();
      if (row === 25) c.render({ restore: { id: 1, text: "R" } });
      await c.finish(true);
      check(c, row === 24 ? "/" : "RD/R", "accepted without later typing");
    }
    if (row === 19 || row === 14 || row === 11) {
      const c = composer(t);
      await prepare(c, row);
      c.remount();
      await c.finish(row !== 11);
      c.render({ preset: { text: "V", serverUnsent: true } });
      check(c, row === 14 ? "VT/T" : "VD/D", "returned after settlement");
    }
    if (row === 19) {
      const c = composer(t);
      await prepare(c, row);
      c.remount();
      c.render({ preset: { text: "W", serverUnsent: true } });
      check(c, "D/D", "before settlement");
      await c.finish(true);
      check(c, "WD/D", "new unsent during inherited send");
      const refusedSend = composer(t);
      await prepare(refusedSend, row);
      refusedSend.remount({ text: "V", serverUnsent: true });
      await refusedSend.finish(false);
      check(refusedSend, "VD/D", "unsent after refusal");
    }
    if (row === 17) {
      const c = composer(t);
      const preset = { text: "V", serverUnsent: true };
      c.render({ preset });
      await c.key("Enter");
      c.type("T");
      c.remount(preset);
      await c.finish(true);
      check(c, "VT/T", "returned server preset");
      c.render({ preset });
      check(c, "VT/T", "stable status");
      c.render({ preset: null });
      c.render({ preset });
      check(c, "VT/T", "same object shown once");

      const later = composer(t);
      later.render({ preset });
      await later.key("Enter");
      later.type("T");
      later.remount();
      await later.finish(true);
      check(later, "T/T", "before return");
      later.render({ preset });
      check(later, "VT/T", "sent preset returned later");
    }
    if (row === 16) {
      const c = composer(t);
      await prepare(c, row);
      c.type("/comp");
      await c.key("Enter");
      assert.ok(c.box.value === "/compact ", "completion");
      assert.equal(c.sent.length, 1);
      await c.finish(true);
    }
    if (row === 26) {
      const c = composer(t);
      c.type("let us go on");
      c.remount({ text: "go", serverUnsent: true });
      assert.ok(c.box.value === "go\nlet us go on", "partial line");
    }
    if (row === 24 || row === 21) {
      const c = composer(t, row === 21);
      await prepare(c, row);
      const original = c.box.value;
      c.type("");
      c.type(original);
      await c.finish(true);
      check(c, start, "retyped");
    }
    if (row === 11 || row === 14) {
      const c = composer(t);
      await prepare(c, row);
      c.leave();
      await c.finish(true);
      c.remount();
      check(c, accepted, "accepted while away");
    }
    if (row === 26) {
      const edited = composer(t);
      const unsent = { text: "V", serverUnsent: true };
      edited.render({ preset: unsent });
      edited.type("D\n" + edited.box.value + "\nT");
      edited.reload();
      edited.render({ preset: unsent });
      check(edited, "DVT/DVT", "edited preset after reload");

      const c = composer(t);
      c.type("D");
      c.remount({ text: "V", serverUnsent: true });
      check(c, preset, "initial preset");
      c.render({
        state: { enabled: false, reason: "disabled", permission: true },
      });
      await c.key("Enter");
      assert.equal(c.sent.length, 0);
      check(c, preset, "disabled");
    }
    if (row === 2) {
      const c = composer(t);
      c.type("/comp");
      await c.key("Tab");
      assert.ok(c.stored() === "/compact ", "command");
      c.type(" ");
      assert.ok(!c.stored(), "blank");
    }
    for (const [event, result] of Object.entries({
      type,
      accepted,
      refused,
      preset,
      reload: restored,
      tab: start,
      change: restored,
      stop,
    })) {
      const c = composer(t, row >= 21 && row <= 23);
      await prepare(c, row);
      check(c, start, "initial");
      const inFlight = row >= 11 && row <= 25;
      assert.equal(c.sent.length, Number(inFlight));
      switch (event) {
        case "type":
          c.type(type[0]);
          break;
        case "accepted":
        case "refused":
          if (!inFlight) await c.key("Enter");
          else await c.key("ArrowUp");
          assert.equal(c.sent.length, Number(row !== 1));
          await c.finish(event === "accepted");
          break;
        case "preset":
          if (row === 26) {
            c.render({ preset: { text: "N" } });
            check(c, start, "suggestion");
          }
          c.render({ preset: { text: "V", serverUnsent: true } });
          break;
        case "reload":
          c.reload();
          break;
        case "tab":
          c.otherTab();
          break;
        case "change":
          c.remount();
          break;
        case "stop":
          c.render({ restore: { id: 2, text: stop[0] } });
          break;
      }
      check(c, result, event);
      if (event === "reload") {
        assert.ok(!c.busy(), "fresh page");
        continue;
      }
      if (inFlight && event !== "accepted" && event !== "refused") {
        await c.finish(true);
        if (event === "tab") check(c, accepted, "acceptance in first tab");
        if (
          (event === "type" && row >= 21) ||
          (event === "preset" && row === 22) ||
          (event === "stop" && (row === 22 || row === 23))
        )
          check(c, result, "late acceptance");
      }
    }
  });
});
for (const outcome of [true, false, "reject"] as const) {
  test(
    "remounted send releases on " +
      (outcome === "reject" ? "rejection" : outcome ? "acceptance" : "refusal"),
    async (t) => {
      const c = composer(t);
      await prepare(c, 24);
      assert.ok(c.busy());
      await c.key("Enter");
      assert.equal(c.sent.length, 1);
      await c.finish(outcome);
      assert.ok(!c.busy());
      await c.key("Enter");
      assert.equal(c.sent.length, 2);
    },
  );
}

test("returning before acceptance cannot send returned text twice", async (t) => {
  const c = composer(t);
  c.render({ preset: { text: "V", serverUnsent: true } });
  await c.key("Enter");
  c.remount({ text: "V", serverUnsent: true });
  await c.finish(true);
  c.render({ preset: null });
  const visible = c.box.value;
  await c.key("Enter");
  assert.deepEqual({ visible, sent: c.sent }, { visible: "", sent: ["V"] });
});

for (const text of ["V", "W"]) {
  for (const before of [true, false]) {
    test(`returned ${text} reaches a remount ${before ? "before" : "after"} release`, async (t) => {
      const c = composer(t);
      const preset = { text: "V", serverUnsent: true };
      c.render({ preset });
      await c.key("Enter");
      c.remount(preset);
      c.render({ preset: null });
      const fresh = { text, serverUnsent: true };
      if (before) c.render({ preset: fresh });
      await c.finish(true);
      if (!before) {
        assert.equal(c.box.value, "");
        c.render({ preset: fresh });
      }
      assert.equal(c.box.value, text);
    });
  }
}

test("an untouched return survives a missing preset without a send", (t) => {
  const c = composer(t);
  c.remount({ text: "V", serverUnsent: true });
  c.render({ preset: null });
  assert.equal(c.box.value, "V");
});

test("a refused send preserves the returned text across a remount", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.render({ preset });
  await c.key("Enter");
  c.remount(preset);
  await c.finish(false);
  c.render({ preset: null });
  assert.equal(c.box.value, "V");
});

test("a fresh return replaces an accepted stored draft on remount", async (t) => {
  const c = composer(t);
  c.type("D");
  await c.key("Enter");
  c.remount();
  c.render({ preset: { text: "W", serverUnsent: true } });
  await c.finish(true);
  assert.equal(c.box.value, "W");
});

test("typing during a remounted send survives a fresh return", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.remount(preset);
  await c.key("Enter");
  c.remount(preset);
  c.type("typing");
  c.render({ preset: null });
  c.render({ preset: { text: "W", serverUnsent: true } });
  await c.finish(true);
  assert.equal(c.box.value, "typing");
});

test("a remount clears the old return while the accepted send reads status", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.remount(preset);
  await c.key("Enter");
  c.remount(preset);
  c.render({ preset: null });
  assert.equal(c.box.value, "");
  await c.finish(true);
});

for (const [sent, remaining] of [
  ["D", ""],
  ["V", ""],
  ["V", "W"],
]) {
  test(`sending a recalled prompt after accepting ${sent} leaves ${remaining || "an empty box"}`, async (t) => {
    const c = composer(t);
    const preset = sent === "V" ? { text: sent, serverUnsent: true } : null;
    if (preset) c.render({ preset });
    else c.type(sent);
    await c.key("Enter");
    c.remount(preset);
    c.render({ preset: null });
    if (remaining)
      c.render({ preset: { text: remaining, serverUnsent: true } });
    await c.finish(true);
    assert.equal(c.box.value, remaining);
    await c.key("ArrowUp");
    assert.equal(c.box.value, "P");
    await c.key("Enter");
    const visible = c.box.value;
    if (!remaining) await c.key("Enter");
    assert.deepEqual(
      { visible, sent: c.sent },
      { visible: remaining, sent: [sent, "P"] },
    );
  });
}

test("Stop text survives acceptance of a remounted return", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.render({ preset });
  await c.key("Enter");
  c.remount(preset);
  c.render({ preset: null });
  c.render({ restore: { id: 1, text: "T" } });
  assert.equal(c.box.value, "T");
  await c.finish(true);
  assert.equal(c.box.value, "T");
});

test("a refusal keeps the full updated return for the next send", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.render({ preset });
  await c.key("Enter");
  c.remount(preset);
  const text = "V\n\nW";
  c.render({ preset: { text, serverUnsent: true } });
  assert.equal(c.box.value, text);
  await c.finish(false);
  assert.equal(c.box.value, text);
  await c.key("Enter");
  assert.deepEqual(c.sent, ["V", text]);
});

test("a fresh return after acceptance survives a missing preset", async (t) => {
  const c = composer(t);
  c.type("D");
  await c.key("Enter");
  c.remount();
  await c.finish(true);
  c.render({ preset: { text: "W", serverUnsent: true } });
  assert.equal(c.box.value, "W");
  c.render({ preset: null });
  assert.equal(c.box.value, "W");
});

for (const ok of [true, false]) {
  for (const text of ["P", "W"]) {
    for (const before of [true, false]) {
      test(`recall keeps V with ${text} arriving ${before ? "before" : "after"} ${ok ? "acceptance" : "refusal"}`, async (t) => {
        const c = composer(t);
        const preset = { text: "V", serverUnsent: true };
        c.render({ preset });
        await c.key("ArrowUp");
        await c.key("Enter");
        assert.deepEqual(c.sent, ["P"]);
        c.remount(preset);
        c.render({ preset: null });
        const fresh = { text, serverUnsent: true };
        if (before) c.render({ preset: fresh });
        await c.finish(ok);
        if (!before) {
          assert.equal(c.box.value, "V");
          c.render({ preset: fresh });
        }
        assert.equal(c.box.value, text + "\nV");
      });
    }
  }
}

test("acceptance leaves ticket text out of a remounted composer", async (t) => {
  const c = composer(t);
  const ticket = { text: "Ticket text" };
  c.render({ preset: ticket });
  await c.key("Enter");
  c.remount(ticket);
  await c.finish(true);
  assert.equal(c.box.value, "");
});

test("a review suggestion arriving after acceptance fills the empty box", async (t) => {
  const c = composer(t);
  c.type("D");
  await c.key("Enter");
  c.remount();
  await c.finish(true);
  assert.equal(c.box.value, "");
  c.render({ preset: { text: "Review suggestion" } });
  assert.equal(c.box.value, "Review suggestion");
});

for (const remounted of [false, true]) {
  test(`deleting a pending edit in the ${remounted ? "remounted" : "original"} box cannot resend accepted text`, async (t) => {
    const c = composer(t);
    const preset = { text: "V", serverUnsent: true };
    c.render({ preset });
    await c.key("Enter");
    if (remounted) c.remount(preset);
    c.type("x");
    c.type("");
    c.remount(preset);
    c.render({ preset: null });
    await c.finish(true);
    const visible = c.box.value;
    await c.key("Enter");
    assert.deepEqual({ visible, sent: c.sent }, { visible: "", sent: ["V"] });
  });
}

test("Ask during a remounted send fills the box on acceptance", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.render({ preset });
  await c.key("Enter");
  c.remount(preset);
  c.render({ preset: { text: "Review suggestion" } });
  await c.finish(true);
  assert.equal(c.box.value, "Review suggestion");
});

test("Stop answers after leaving a chat", (t) => {
  const c = composer(t);
  const answer = c.stop();
  c.leave();
  answer();
  answer();
  c.remount();
  check(c, "R/R", "returned");
});

test("a late Stop merges once with typing in the reopened chat", (t) => {
  const c = composer(t);
  const answer = c.stop();
  c.remount();
  c.type("D");
  answer();
  answer();
  check(c, "RD/RD", "returned");
  c.type(c.box.value + "\nT");
  check(c, "RDT/RDT", "edited");
});

test("acceptance while away keeps the late Stop alone", async (t) => {
  const c = composer(t);
  const answer = c.stop();
  c.type("D");
  await c.key("Enter");
  c.leave();
  answer();
  await c.finish(true);
  c.remount();
  check(c, "R/R", "accepted");
});

test("the same Stop text can return after acceptance", async (t) => {
  const c = composer(t);
  c.render({ restore: { id: 1, text: "R" } });
  await c.key("Enter");
  await c.finish(true);
  check(c, "/", "accepted");
  c.remount();
  check(c, "/", "still empty");
  c.render({ restore: { id: 2, text: "R" } });
  check(c, "R/R", "second Stop");
});

test("a late refusal keeps the typed draft in the original session", async (t) => {
  const a = crypto.randomUUID();
  const c = composer(t, false, a);
  c.type("Check");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["Check"]);
  c.leave();
  c.render({ draftKey: crypto.randomUUID() });
  await c.finish(false);
  check(c, "/", "other session");
  c.leave();
  c.render({ draftKey: a });
  assert.equal(c.box.value, "Check");
  assert.equal(c.stored(), "Check");
});

test("switching sessions on a card routes Stop to A while B shows", (t) => {
  const a = crypto.randomUUID();
  const c = composer(t, false, a);
  const answer = c.stop();
  c.leave();
  c.render({ draftKey: crypto.randomUUID() });
  c.type("B");
  answer();
  check(c, "B/B", "other session");
  c.leave();
  c.render({ draftKey: a });
  check(c, "R/R", "original session");
});

test("Stop stores only the return over an untouched server preset", (t) => {
  const c = composer(t);
  c.render({ preset: { text: "N", serverUnsent: true } });
  c.render({ restore: { id: 1, text: "R" } });
  check(c, "RN/R", "preset");
});

test("reload preserves unedited Stop text", (t) => {
  const c = composer(t);
  c.render({ restore: { id: 1, text: "R" } });
  c.reload();
  check(c, "R/R", "reload");
});

test("changing chats preserves unedited Stop text", (t) => {
  const c = composer(t);
  c.render({ restore: { id: 1, text: "R" } });
  assert.equal(c.box.value, "R");
  c.remount();
  assert.equal(c.box.value, "R");
  assert.equal(c.stored(), "R");
});

test("a late Stop and the server preset survive recall acceptance after reopening", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.render({ preset });
  await c.key("ArrowUp");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["P"]);
  const answer = c.stop("M");
  c.leave();
  answer();
  c.remount(preset);
  await c.finish(true);
  c.render({ preset: null });
  check(c, "MV/MV", "after acceptance");
});

test("an accepted recall keeps the server preset after switching chats", async (t) => {
  const c = composer(t);
  c.render({ preset: { text: "V", serverUnsent: true } });
  await c.key("ArrowUp");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["P"]);
  await c.finish(true);
  c.remount();
  check(c, "V/V", "reopened");
});

test("a refused recall shows the server preset once", async (t) => {
  const c = composer(t);
  const preset = { text: "V", serverUnsent: true };
  c.render({ preset });
  await c.key("ArrowUp");
  await c.key("Enter");
  await c.finish(false);
  assert.equal(c.box.value, "P\nV");
  c.remount(preset);
  check(c, "V/V", "reopened after refusal");
});

test("an expanded server preset includes the saved draft once after a refused recall", async (t) => {
  const c = composer(t);
  c.render({ preset: { text: "V", serverUnsent: true } });
  await c.key("ArrowUp");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["P"]);
  await c.finish(false);
  assert.equal(c.stored(), "V");
  const preset = { text: "V\n\nW", serverUnsent: true };
  c.render({ preset });
  c.remount(preset);
  assert.equal(c.box.value, preset.text);
});

test("reopening a card during a send cannot submit the return twice", async (t) => {
  const c = composer(t);
  c.remount(unsentPreset("returned"));
  await c.key("Enter");
  c.remount(unsentPreset("returned"));
  assert.ok(c.busy());
  await c.key("Enter");
  c.render({ preset: null });
  await c.finish(true);
  assert.equal(c.box.value, "");
  assert.deepEqual(c.sent, ["returned"]);
});

test("returned text leaves focus on another input", (t) => {
  const c = composer(t);
  const other = fakeElement("input");
  c.document.activeElement = other;
  c.render({ preset: unsentPreset("returned") });
  assert.equal(c.document.activeElement, other);
  assert.equal(c.box.value, "returned");
});

test("returned text leaves focus in a dialog, menu, or listbox outside the composer", (t) => {
  const c = composer(t);
  for (const role of ["dialog", "menu", "listbox"]) {
    const overlay = fakeElement("div", role);
    c.document.activeElement = overlay;
    c.render({ preset: unsentPreset(role) });
    assert.equal(c.document.activeElement, overlay, role);
  }
});

test("returned text focuses the composer when the focused dialog contains it", (t) => {
  const c = composer(t);
  c.document.activeElement = fakeElement("div", "dialog", c.box);
  c.render({ preset: unsentPreset("returned") });
  assert.equal(c.document.activeElement, c.box);
});

test("returned text moves focus from a button to the textarea", (t) => {
  const c = composer(t);
  c.document.activeElement = fakeElement("button");
  c.render({ preset: unsentPreset("returned") });
  assert.equal(c.document.activeElement, c.box);
});

test("returned text preserves the caret in the focused textarea", (t) => {
  const c = composer(t);
  c.type("draft");
  c.box.focus();
  c.box.setSelectionRange(2, 2);
  c.render({ preset: unsentPreset("returned") });
  assert.equal(c.document.activeElement, c.box);
  assert.equal(c.box.selectionStart, 2);
  assert.equal(c.box.selectionEnd, 2);
});

test("returned text focuses the textarea when nothing has focus", (t) => {
  const c = composer(t);
  c.document.activeElement = c.document.body;
  c.render({ preset: unsentPreset("returned") });
  assert.equal(c.document.activeElement, c.box);
});

test("Ask moves focus from another element to the textarea", (t) => {
  const c = composer(t);
  c.document.activeElement = fakeElement("input");
  c.render({ preset: { text: "Review suggestion" } });
  assert.equal(c.document.activeElement, c.box);
});

test("Enter cannot answer a new question with returned chat text", async (t) => {
  const c = composer(t);
  const preset = unsentPreset("Q");
  c.session(false, preset);
  assert.equal(c.box.value, "Q");
  c.session(true, preset);
  await c.key("Enter");
  assert.deepEqual(c.answers, [], "Enter sent returned chat text as an answer");
});

test("a question starts empty over a returned prompt and keeps the same textarea ref", (t) => {
  const c = composer(t);
  const preset = unsentPreset("Q");
  c.session(false, preset);
  const ref = c.field().ref;
  c.session(true, preset);
  assert.equal(c.box.value, "");
  assert.equal(c.field().ref, ref);
  c.type("two ");
  assert.equal(c.box.value, "two ");
  assert.equal(c.stored(), "");
  c.session(false, preset);
  assert.equal(c.box.value, "Q");
  assert.equal(c.field().ref, ref);
});

test("typed Enter leaves the ordinary draft and its attachments intact", async (t) => {
  const c = composer(t);
  c.session(false);
  c.type("ordinary");
  await c.paste();
  assert.ok(c.field()["data-has-attachments"]);
  c.session(true);
  c.type("only this");
  assert.equal(c.stored(), "ordinary");
  await c.key("Enter");
  assert.deepEqual(c.answers, [
    { choice: "answer", answers: { "Which files?": "only this" } },
  ]);
  assert.equal(c.stored(), "ordinary");
  c.session(false);
  assert.equal(c.box.value, "ordinary");
  assert.ok(c.field()["data-has-attachments"]);
  assert.equal(c.visibleFiles(), 1);
  await c.key("Enter");
  assert.deepEqual(c.sent, []);
  await c.key("Enter");
  assert.deepEqual(c.sent, ["ordinary"]);
  assert.deepEqual(c.uploaded, [["note.txt"]]);
  await c.finish(true);
});

test("a new step and a replacement request each start empty", async (t) => {
  const c = composer(t);
  const questions = [
    { question: "First", options: ["All"], multiSelect: true },
    { question: "Second", options: ["None"], multiSelect: false },
  ];
  c.session(true, null, { questions });
  c.type("one");
  await c.key("Enter");
  assert.equal(c.box.value, "");
  assert.deepEqual(c.answers, []);
  c.type("two");
  await c.key("Enter");
  assert.deepEqual(c.answers, [
    { choice: "answer", answers: { First: "one", Second: "two" } },
  ]);
  c.session(true, null, { questions, id: "next" });
  assert.equal(c.box.value, "");
});

test("answer text has no prompt recall or command menu", async (t) => {
  const c = composer(t);
  c.session(true);
  await c.key("ArrowUp");
  assert.equal(c.box.value, "");
  c.type("/model");
  assert.equal(c.field()["aria-expanded"], undefined);
  await c.key("Enter");
  assert.deepEqual(c.answers, [
    { choice: "answer", answers: { "Which files?": "/model" } },
  ]);
  assert.deepEqual(c.sent, []);
});

test("closing a question leaves the focused button alone", (t) => {
  const c = composer(t);
  c.session(true);
  const button = fakeElement("button");
  c.document.activeElement = button;
  c.session(false);
  assert.equal(c.document.activeElement, button);
  assert.equal(c.focusCalls(), 0);
});

for (const outcome of ["refusal", "Stop"]) {
  test(`an ordinary send followed by ${outcome} restores only the prompt during a question`, async (t) => {
    const c = composer(t);
    c.session(false);
    c.type("prompt");
    await c.key("Enter");
    c.session(true);
    c.type("answer");
    if (outcome === "Stop") c.stop("prompt")();
    await c.finish(outcome === "Stop");
    assert.equal(c.box.value, "answer");
    c.session(false);
    assert.equal(c.box.value, "prompt");
    assert.equal(c.stored(), "prompt");
  });
}

test("a late answer failure after close leaves ordinary edits intact", async (t) => {
  const c = composer(t);
  c.session(false);
  c.type("prompt");
  c.session(true);
  c.type("answer");
  await c.key("Enter");
  assert.equal(c.answers.length, 1);
  c.session(false, null, { pending: "request" });
  assert.equal(c.box.value, "prompt");
  c.type("new prompt");
  c.session(false, null, { failed: "request" });
  assert.equal(c.box.value, "new prompt");
  assert.equal(c.stored(), "new prompt");
});

test("a preset arriving during a question updates only the prompt without focusing", (t) => {
  const c = composer(t);
  c.session(true);
  c.type("answer");
  const preset = unsentPreset("Q");
  c.session(true, preset);
  assert.equal(c.box.value, "answer");
  assert.equal(c.focusCalls(), 0);
  c.session(false, preset);
  assert.equal(c.box.value, "Q");
  assert.equal(c.focusCalls(), 0);
});

test("hidden prompt files never enter a held question over a disabled composer", async (t) => {
  const c = composer(t);
  c.session(false);
  await c.paste();
  c.session(true, null, { terminal: "held", disabled: true });
  assert.equal(c.field().disabled, false);
  assert.equal(c.visibleFiles(), 0);
  assert.ok(c.field()["data-has-attachments"]);
  c.type("answer");
  await c.key("Enter");
  assert.equal(c.answers.length, 1);
  assert.deepEqual(c.uploaded, []);
  c.session(false, null, { disabled: true });
  assert.equal(c.field().disabled, true);
  assert.ok(c.field()["data-has-attachments"]);
});

test("a file pasted into an answer is refused and never added to the prompt", async (t) => {
  const c = composer(t);
  c.session(true);
  c.type("answer");
  await c.paste();
  assert.equal(c.feedback()?.text, OTHER_FILES_REFUSAL);
  assert.equal(c.box.value, "answer");
  assert.deepEqual(c.answers, []);
  c.session(false);
  assert.equal(c.field()["data-has-attachments"], undefined);
});

const heldQuestion: StreamRequest = {
  id: "held",
  kind: "question",
  toolName: "Tool",
  summary: "Choose",
  input: "",
  canAllowSession: false,
  at: "t",
  questions: [{ question: "Checks", options: ["Lint"], multiSelect: true }],
};

function fakeTextarea(t: TestContext, c: ReturnType<typeof composer>) {
  const previous = Object.getOwnPropertyDescriptor(
    globalThis,
    "HTMLTextAreaElement",
  );
  Object.assign(globalThis, {
    HTMLTextAreaElement: class {
      static [Symbol.hasInstance](value: unknown) {
        return value === c.box;
      }
    },
  });
  t.after(() => {
    if (previous)
      Object.defineProperty(globalThis, "HTMLTextAreaElement", previous);
    else Reflect.deleteProperty(globalThis, "HTMLTextAreaElement");
  });
}

test("panel autofocus preserves a focused nonempty prompt and takes focus from an empty one", (t) => {
  const c = composer(t);
  fakeTextarea(t, c);
  for (const prompt of ["prompt", ""]) {
    c.session(false);
    c.type(prompt);
    c.box.focus();
    c.session(true, null, { requests: [heldQuestion], panel: true });
    assert.equal(c.box.value, "");
    assert.equal(c.document.activeElement, prompt ? c.box : c.panel);
  }
});

test("a held question keeps its picks when a permission briefly comes first", async (t) => {
  const c = composer(t);
  const permission: StreamRequest = {
    ...heldQuestion,
    id: "permission",
    kind: "permission",
    questions: [],
  };
  const options: SessionOptions = {
    terminal: "held",
    requests: [heldQuestion],
  };
  c.session(true, null, options);
  c.pick("Lint");
  c.session(true, null, { ...options, requests: [permission, heldQuestion] });
  c.session(true, null, options);
  c.type("Build");
  await c.key("Enter");
  assert.deepEqual(c.answers, [
    { choice: "answer", answers: { Checks: "Lint, Build" } },
  ]);
});

test("terminal read-only questions, permissions and plans keep the ordinary text", (t) => {
  const c = composer(t);
  const preset = unsentPreset("Q");
  c.session(false, preset);
  for (const kind of ["question", "permission", "plan"] as const) {
    c.session(true, preset, {
      kind,
      terminal: kind === "question" ? "readOnly" : undefined,
    });
    assert.equal(c.box.value, "Q");
  }
});

test("a multi-select answer includes a panel pick and only the typed addition", async (t) => {
  const c = composer(t);
  c.session(true, unsentPreset("Q"), {
    questions: [{ question: "Checks", options: ["Lint"], multiSelect: true }],
  });
  c.pick("Lint");
  c.type("Build");
  await c.key("Enter");
  assert.deepEqual(c.answers, [
    { choice: "answer", answers: { Checks: "Lint, Build" } },
  ]);
});

test("a dropped answer file is refused without disturbing the prompt", (t) => {
  const c = composer(t);
  const preset = unsentPreset("Q");
  c.session(true, preset);
  c.dropFile();
  assert.equal(c.feedback()?.text, OTHER_FILES_REFUSAL);
  c.session(false, preset);
  assert.equal(c.box.value, "Q");
  assert.equal(c.visibleFiles(), 0);
});

test("a pending ordinary send does not block an answer or settle its draft", async (t) => {
  const c = composer(t);
  c.session(false);
  c.type("ordinary");
  await c.key("Enter");
  c.session(true);
  c.type("answer");
  await c.key("Enter");
  assert.equal(c.answers.length, 1);
  assert.equal(c.stored(), "ordinary");
  c.session(false);
  await c.finish(false);
  assert.equal(c.box.value, "ordinary");
});

test("the first Enter sends text typed after returning to an empty prompt", async (t) => {
  const c = composer(t);
  c.session(true);
  c.type("answer");
  c.session(false);
  c.type("new message");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["new message"]);
  await c.finish(true);
});

test("the first Enter sends an edited return even after retyping the original", async (t) => {
  const c = composer(t);
  const preset = unsentPreset("Q");
  c.session(true, preset);
  c.session(false, preset);
  c.type("edited");
  c.type("Q");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["Q"]);
  await c.finish(true);
});

test("the first Enter sends a replacement preset after a question closes", async (t) => {
  const c = composer(t);
  const preset = unsentPreset("Q");
  c.session(true, preset);
  c.session(false, preset);
  c.session(false, unsentPreset("replacement"));
  await c.key("Enter");
  assert.deepEqual(c.sent, ["replacement"]);
  await c.finish(true);
});

test("an attachment alone guards the first Enter after a question closes", async (t) => {
  const c = composer(t);
  c.session(false);
  await c.paste();
  c.session(true);
  c.session(false);
  await c.key("Enter");
  assert.deepEqual(c.uploaded, []);
  await c.key("Enter");
  assert.deepEqual(c.uploaded, [["note.txt"]]);
  await c.finish(true);
});

test("external question close guards only the first sendable Enter", async (t) => {
  const c = composer(t);
  const preset = unsentPreset("Q");
  c.session(true, preset);
  c.type("answer");
  c.session(false, preset, { disabled: true });
  await c.key("Enter");
  c.session(false, preset, { sending: true });
  await c.key("Enter");
  c.session(false, preset);
  await c.key("Enter");
  assert.deepEqual(c.sent, []);
  assert.equal(c.box.value, "Q");
  await c.key("Enter");
  assert.deepEqual(c.sent, ["Q"]);
  await c.finish(true);
});

test("double Enter and held Enter cannot send the returned prompt", async (t) => {
  const c = composer(t);
  const preset = unsentPreset("Q");
  c.session(true, preset);
  c.type("answer");
  await c.key("Enter");
  await c.key("Enter");
  c.session(false, preset);
  await c.key("Enter", undefined, true);
  await c.key("Enter", undefined, true);
  await c.key("Enter");
  await c.key("Enter", undefined, true);
  assert.deepEqual(c.sent, []);
  assert.equal(c.box.value, "Q");
  c.session(true, preset, { id: "next" });
  c.type("another");
  await c.key("Enter");
  assert.equal(c.answers.length, 2);
  c.session(false, preset);
  await c.key("Enter");
  assert.deepEqual(c.sent, []);
});

for (const method of ["Enter", "panel"]) {
  test(`after ${method} answers, ordinary edits survive close and sending stays blocked`, async (t) => {
    const c = composer(t);
    const preset = unsentPreset("Q");
    c.session(true, preset, { disabled: true });
    c.type("answer");
    if (method === "Enter") await c.key("Enter");
    else c.panelSend();
    assert.equal(c.answers.length, 1);
    assert.equal(c.box.value, "Q");
    assert.equal(c.field().disabled, false);
    c.type("ordinary");
    assert.equal(c.stored(), "ordinary");
    assert.ok(c.busy());
    await c.key("Enter");
    assert.equal(c.answers.length, 1);
    assert.deepEqual(c.sent, []);
    c.session(false, preset);
    assert.equal(c.box.value, "ordinary");
    await c.key("Enter");
    assert.deepEqual(c.sent, ["ordinary"]);
    await c.finish(true);
  });
}

test("a listed question refuses an ordinary send callback", async (t) => {
  const c = composer(t);
  c.session(true);
  await c.finish(true);
  let result = true;
  await act(async () => {
    result = await c.sendPrompt();
  });
  assert.equal(result, false);
  assert.deepEqual(c.sent, []);
});

test("a failed answer restores its input and permits a panel retry", async (t) => {
  const c = composer(t);
  c.session(true);
  c.type("answer");
  await c.key("Enter");
  assert.equal(c.box.value, "");
  c.type("ordinary");
  c.session(true, null, { failed: "request" });
  assert.equal(c.box.value, "answer");
  c.panelSend();
  assert.equal(c.answers.length, 2);
  c.session(true, null, { pending: "request" });
  assert.equal(c.box.value, "ordinary");
});

test("a replacement question keeps focus only when the previous answer had text", (t) => {
  const c = composer(t);
  fakeTextarea(t, c);
  for (const text of ["answer", ""]) {
    c.session(true, null, { requests: [heldQuestion], panel: true });
    c.type(text);
    c.box.focus();
    c.session(true, null, {
      requests: [{ ...heldQuestion, id: "B" }],
      panel: true,
    });
    assert.equal(c.box.value, "");
    assert.equal(c.document.activeElement, text ? c.box : c.panel);
    c.session(false);
  }
});

test("identical question labels keep separate inputs across panel navigation", async (t) => {
  const c = composer(t);
  const question = { question: "Same", options: ["All"], multiSelect: true };
  c.session(true, null, { questions: [question, question] });
  c.pick("All");
  c.type("first ");
  await c.key("Enter");
  assert.equal(c.box.value, "");
  assert.equal(c.panelDraft().others.Same, "");
  assert.deepEqual(c.panelDraft().picks.Same, []);
  c.type("second");
  c.back();
  assert.equal(c.box.value, "first ");
  assert.equal(c.panelDraft().others.Same, "first");
  assert.deepEqual(c.panelDraft().picks.Same, ["All"]);
  c.panelSend();
  assert.equal(c.box.value, "second");
});

test("answer text and hidden prompts each block Park", (t) => {
  const c = composer(t);
  c.session(true);
  c.type("answer");
  assert.ok(c.draftPresent());
  c.type("");
  assert.equal(c.draftPresent(), false);
  c.session(true, unsentPreset("Q"));
  assert.ok(c.draftPresent());
});

test("held Enter leaves the old command prefix untouched after answering", async (t) => {
  const c = composer(t);
  c.session(false);
  c.type("/comp");
  c.session(true);
  c.type("yes");
  await c.key("Enter");
  assert.ok(await c.key("Enter", undefined, true));
  c.session(false);
  assert.ok(await c.key("Enter", undefined, true));
  assert.deepEqual(c.answers, [
    { choice: "answer", answers: { "Which files?": "yes" } },
  ]);
  assert.deepEqual(c.sent, []);
  assert.equal(c.box.value, "/comp");
  assert.equal(c.stored(), "/comp");
});

for (const [initial, returned] of [
  [null, "Q"],
  ["Q", "Q\n\nR"],
] as const) {
  test(`held Enter ignores returned text that ${initial ? "changes" : "arrives"} before close`, async (t) => {
    const c = composer(t);
    c.session(true, unsentPreset(initial));
    c.type("yes");
    await c.key("Enter");
    const preset = unsentPreset(returned);
    c.session(true, preset);
    assert.equal(c.box.value, returned);
    assert.ok(await c.key("Enter", undefined, true));
    c.session(false, preset);
    assert.ok(await c.key("Enter", undefined, true));
    assert.deepEqual(c.sent, []);
    assert.equal(c.answers.length, 1);
    assert.equal(c.box.value, returned);
  });
}

test("held Enter cannot submit a typed answer", async (t) => {
  const c = composer(t);
  c.session(true);
  c.type("yes");
  assert.ok(await c.key("Enter", undefined, true));
  assert.deepEqual(c.answers, []);
  assert.equal(c.box.value, "yes");
});

test("a direct composer still accepts held Enter", async (t) => {
  const c = composer(t);
  c.type("ordinary");
  await c.key("Enter", undefined, true);
  assert.deepEqual(c.sent, ["ordinary"]);
  await c.finish(true);
});

test("refused files return once to the sending draft even across a second refusal", async (t) => {
  const a = crypto.randomUUID();
  const c = composer(t, false, a);
  c.type("Check");
  await c.paste();
  await c.paste(new File(["GIF89a"], "picture.gif"));
  await c.key("Enter");
  c.leave();
  c.render({ draftKey: crypto.randomUUID() });
  await c.finish(false);
  assert.equal(c.field()["data-has-attachments"], undefined);
  c.leave();
  c.render({ draftKey: a });
  assert.equal(c.box.value, "Check");
  assert.ok(c.field()["data-has-attachments"]);
  assert.equal(c.visibleFiles(), 2);
  await c.key("Enter");
  assert.deepEqual(c.uploaded[1], ["note.txt", "picture.gif"]);
  assert.equal(c.visibleFiles(), 2);
});

test("a file-only refusal reaches a draft that reopened during send", async (t) => {
  const c = composer(t, false, crypto.randomUUID());
  await c.paste();
  await c.key("Enter");
  c.remount();
  await c.finish(false);
  assert.ok(c.field()["data-has-attachments"]);
  assert.equal(c.visibleFiles(), 1);
});

test("reload after stash clears only the chat draft and restores files on Mod+S", async (t) => {
  const c = composer(t);
  c.type("saved");
  await c.paste();
  await c.key("s");
  c.reload();
  assert.equal(c.field().value, "");
  assert.match(c.stash() ?? "", /note.txt/);
  await c.key("s");
  assert.equal(c.field().value, "saved");
  assert.equal(c.visibleFiles(), 1);
});
test("pending, locked and question composers keep their drafts", async (t) => {
  const c = composer(t);
  c.type("held");
  c.render({ pending: true });
  await c.key("s");
  c.render({
    pending: false,
    state: { enabled: true, lock: { text: "locked" } },
  });
  await c.key("s");
  c.render({ state: { enabled: true } });
  assert.equal(c.field().value, "held");
  c.session(true);
  c.type("answer");
  await c.key("s");
  assert.equal(c.field().value, "answer");
  assert.equal(c.stash(), undefined);
});
test("failed send returns its own text without changing a stash", async (t) => {
  const c = composer(t);
  c.type("saved");
  await c.key("s");
  const stash = c.stash();
  assert.ok(stash);
  c.type("retry");
  await c.key("Enter");
  await c.finish(false);
  assert.equal(c.field().value, "retry");
  assert.equal(c.stash(), stash);
});
test("blocked storage leaves the draft and attachments intact", async (t) => {
  const c = composer(t);
  c.type("keep");
  await c.paste();
  c.block();
  await c.key("s");
  assert.equal(c.field().value, "keep");
  assert.equal(c.visibleFiles(), 1);
});
test("stashing a recall keeps the underlying draft and consumes a preset once", async (t) => {
  const c = composer(t);
  c.type("mine");
  await c.key("ArrowUp");
  await c.key("s");
  assert.equal(c.field().value, "mine");
  c.type("");
  const preset = { text: "suggestion" };
  c.render({ preset });
  await c.key("s");
  c.render({ preset });
  assert.equal(c.field().value, "");
});
test("the stash follows a chat switch while typed drafts stay separate", async (t) => {
  const c = composer(t);
  c.type("shared");
  await c.key("s");
  c.type("private");
  c.leave();
  c.render({ draftKey: "another" });
  assert.equal(c.field().value, "");
  await c.key("s");
  assert.equal(c.field().value, "shared");
});

test("restoring from the badge appends to the live text and persists it in this chat", async (t) => {
  const c = composer(t);
  c.type("saved");
  await c.key("s");
  c.type("here  ");
  c.openMenu();
  c.take(false);
  assert.equal(c.field().value, "here\n\nsaved");
  assert.equal(c.stored(), "here\n\nsaved");
  assert.equal(c.menu()?.entries.length, 0);
});

test("deleting the last entry closes the menu without changing the draft", async (t) => {
  const c = composer(t);
  c.type("saved");
  await c.key("s");
  c.type("current");
  c.openMenu();
  assert.ok(c.menu()?.open);
  c.take(true);
  assert.equal(c.menu()?.open, false);
  assert.equal(c.menu()?.entries.length, 0);
  assert.equal(c.field().value, "current");
});

test("a pending send cannot stash new typing before the refusal returns", async (t) => {
  const c = composer(t);
  c.type("first");
  await c.key("Enter");
  c.type("second");
  await c.key("s");
  assert.equal(c.stash(), undefined);
  assert.equal(c.field().value, "second");
  await c.finish(false);
  assert.equal(c.field().value, "first\nsecond");
});

test("a stashed server return stays hidden until a successful send or a different return", async (t) => {
  for (const [action, expected] of [
    ["remount", ""],
    ["reload", ""],
    ["switch", ""],
    ["toggle", ""],
    ["send", "returned"],
    ["failed", "next"],
    ["parked failure", ""],
    ["merged", ""],
    ["own text", "returned"],
    ["different", "changed"],
    ["Ask", "returned"],
  ]) {
    const draftKey = crypto.randomUUID();
    const c = composer(t, action === "parked failure", draftKey);
    const preset = unsentPreset("returned");
    if (action === "merged") {
      c.type("mine");
      c.remount(preset);
      assert.equal(c.field().value, "returned\nmine");
    } else {
      if (action === "own text") c.type("not returned");
      c.render({ preset });
      if (action === "own text") assert.equal(c.field().value, "not returned");
    }
    await c.key("s");
    assert.equal(c.field().value, "", action);
    switch (action) {
      case "remount":
      case "merged":
      case "own text":
        c.remount(unsentPreset("returned"));
        break;
      case "reload":
        c.reload();
        c.render({ preset: unsentPreset("returned") });
        break;
      case "switch":
        c.leave();
        c.render({ draftKey: "another", preset });
        assert.equal(c.field().value, "returned");
        c.leave();
        c.render({ draftKey, preset });
        break;
      case "toggle":
        c.render({ preset: { text: "Ask about a finding" } });
        c.type("");
        c.render({ preset: null });
        c.render({ preset });
        break;
      case "send":
      case "failed":
      case "parked failure":
        c.type("next");
        await c.key("Enter");
        await c.finish(action === "send");
        assert.equal(c.field().value, action === "send" ? "" : "next");
        if (action === "failed") c.remount(preset);
        else {
          if (action === "parked failure") c.type("");
          c.render({ preset: unsentPreset("returned") });
        }
        break;
      case "different":
        c.render({ preset: unsentPreset("changed") });
        break;
      case "Ask":
        c.render({ preset: { text: "returned" } });
        break;
    }
    assert.equal(c.field().value, expected, action);
    if (action === "different" || action === "send") {
      c.remount(preset);
      assert.equal(c.field().value, "returned");
    }
  }
});

test("held Enter follows the send preference both in and outside an answer", async (t) => {
  const c = composer(t);
  for (const asking of [false, true]) {
    c.session(asking);
    c.type("two\nlines");
    for (const mode of ["mod-enter", "mod-enter-multiline"]) {
      c.sendKey(mode);
      assert.equal(await c.key("Enter", undefined, true), false);
    }
  }
  assert.deepEqual(c.sent, []);
  assert.deepEqual(c.answers, []);
});

test("held Enter sends from a session without an answer", async (t) => {
  const c = composer(t);
  c.session(false);
  c.type("ordinary");
  await c.key("Enter", undefined, true);
  assert.deepEqual(c.sent, ["ordinary"]);
  await c.finish(true);
});

for (const action of ["edit", "send", "file"]) {
  test("a stash warning clears on " + action, async (t) => {
    const c = composer(t);
    c.type("draft");
    c.block();
    await c.key("s");
    assert.match(c.alerts(), /unchanged/);
    if (action === "edit") c.type("new draft");
    else if (action === "file") await c.paste();
    else {
      await c.key("Enter");
      await c.finish(true);
    }
    assert.doesNotMatch(c.alerts(), /unchanged/);
  });
}

test("an oversized file alone stays attached when nothing would be stashed", async (t) => {
  const c = composer(t);
  await c.paste(new File(["x".repeat(2025001)], "large.txt"));
  await c.key("s");
  assert.equal(c.visibleFiles(), 1);
  assert.equal(c.stash(), undefined);
  assert.match(c.alerts(), /too large.*smaller/i);
  c.removeFile();
  assert.equal(c.visibleFiles(), 0);
  assert.equal(c.alerts(), "");
});
