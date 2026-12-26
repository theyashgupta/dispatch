import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SetStateAction,
} from "react";
import {
  ArrowUp,
  MessageSquare,
  ShieldQuestion,
  SquareTerminal,
} from "lucide-react";
import type { Delivery } from "../../../shared/chat-queue.js";
import { SESSION_INPUT_MAX } from "../../../shared/orchestrator-limits.js";
import {
  SESSION_ATTACHMENT_MAX_BYTES,
  type SessionAttachmentUpload,
} from "../../../shared/session-attachments.js";
import type { SessionTone } from "../../../shared/session-states.js";
import { SessionLamp } from "@/components/badges/SessionLamp";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { mergeReturn, openDraft } from "./composer-draft";
import { stepHistory, type Prompt } from "./composer-history";
import {
  modifier,
  useSendKey,
  requiresModifier,
  submission,
  useComposerRedirect,
} from "./composer-keys";
import { useComposerStash } from "./composer-stash";
import { StashMenu } from "./StashMenu";
import { StopButton } from "./StopButton";
import { attachmentsToRestore, mergeRestore } from "./composer-stop";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  admitAttachments,
  hasSendableContent,
  pasteTakesFiles,
  toBase64,
  unreadableRefusal,
} from "../../../shared/composer-attachments.js";
import {
  BUILTIN_COMMANDS,
  commandMenu,
  commandOptionId,
  TERMINAL_ONLY_REASON,
  type CommandItem,
  type ComposerCapabilities,
} from "../../../shared/chat-commands.js";
import { modelLockNote } from "../../../shared/composer-model.js";
import type { ComposerModel } from "../../../shared/model-picker.js";
import {
  DEFAULT_COMPOSER_LABELS,
  draftRefusal,
  type ComposerState,
} from "../../../shared/composer-state.js";
import type { TerminalAction } from "../../../shared/stream-chat.js";
import {
  ComposerAttachButton,
  ComposerAttachmentStrip,
  type ComposerAttachment,
} from "./ComposerAttachments";
import type { ComposerAccount } from "../../../shared/composer-account.js";
import {
  fileTrigger,
  insertMention,
  type FileMention,
  type FileSearch,
} from "../../../shared/file-mentions.js";
import { CommandMenu, FileMenu } from "./CommandMenu";
import { ComposerAccountControl } from "./ComposerAccountControl";
import { ComposerModelControl } from "./ComposerModelControl";

export interface ComposerTerminal {
  action: TerminalAction;
  pending: boolean;
  onAction: () => void;
}

interface ChatComposerProps {
  answer?: {
    replacingText: boolean;
    value: string;
    onChange: (text: string) => void;
    onFiles: () => void;
    onSubmit: (text: string) => void;
  } | null;
  prompts?: readonly Prompt[];
  agentLabel?: string;
  state: ComposerState;
  pending: boolean;
  feedback: { text: string; error: boolean } | null;
  onDraftChange?: (present: boolean) => void;
  onSend: (
    text: string,
    attachments: SessionAttachmentUpload[],
    delivery?: Delivery,
  ) => Promise<boolean>;
  onOpenTerminal?: () => void;
  status?: { label: string; tone: SessionTone } | null;
  requestOpen?: boolean;
  stop?: { pending: boolean; onStop: () => void } | null;
  hint?: string | null;
  terminal?: ComposerTerminal | null;
  terminalError?: string | null;
  model?: ComposerModel | null;
  account?: ComposerAccount | null;
  draftKey?: string;
  preset?: { text: string; serverUnsent?: boolean } | null;
  restore?: { id: number; text: string } | null;
  controls?: ReactNode;
  placeholder?: string;
  runtime?: "stream" | "tmux";
  capabilities?: ComposerCapabilities;
  searchFiles?: FileSearch;
  commands?: readonly CommandItem[];
}

type Note = { text: string; error: boolean };

export function ChatComposer({
  agentLabel,
  answer,
  prompts = [],
  state,
  pending: sendPending,
  feedback,
  onDraftChange,
  onSend,
  onOpenTerminal,
  status = null,
  requestOpen = false,
  stop = null,
  hint = null,
  terminal = null,
  terminalError = null,
  model = null,
  account = null,
  draftKey,
  preset: offered = null,
  restore = null,
  controls = null,
  placeholder,
  runtime = "tmux",
  capabilities,
  searchFiles,
  commands = BUILTIN_COMMANDS,
}: ChatComposerProps) {
  const paired = model !== null && status !== null;
  const onStored = state.enabled ? state.onStored : undefined;
  const parkedNotice = state.enabled ? state.parkedNotice : undefined;
  const agent =
    (state.enabled && state.agentLabel) || agentLabel || model?.agentLabel;
  const labels = parkedNotice
    ? { label: "Message session", placeholder: "Write a message" }
    : agent
      ? { label: `Message ${agent}`, placeholder: `Reply to ${agent}` }
      : DEFAULT_COMPOSER_LABELS;
  const [saved] = useState(() => openDraft(draftKey));
  const [skipped, setSkipped] = useState(saved.stashedReturn);
  const preset =
    offered?.serverUnsent && offered.text === skipped ? null : offered;
  useLayoutEffect(() => {
    if (skipped && offered?.serverUnsent && offered.text !== skipped) {
      saved.saveStashedReturn("");
      setSkipped("");
    }
  }, [offered, saved, skipped]);
  const [submitting, setSubmitting] = useState(!!saved.inherited);
  const [restored, setRestored] = useState(!!saved.initial);
  const [localDraft, setDraft] = useState(
    saved.initial || (preset?.text ?? ""),
  );
  const [initialPreset] = useState(preset);
  const initialReturn =
    !saved.initial && initialPreset?.serverUnsent ? initialPreset : null;
  const [inherited, setInherited] = useState<
    "pending" | "accepted" | "refused" | null
  >(saved.inherited ? "pending" : null);
  const followServer =
    inherited === "accepted" ||
    (inherited !== null &&
      initialReturn !== null &&
      (submitting || preset !== null));
  const serverDraft =
    preset && (preset.serverUnsent || preset !== initialPreset)
      ? preset.text
      : "";
  const draft = followServer ? serverDraft : localDraft;
  const [preview, setPreview] = useState<Prompt | null>(null);
  const prompt = preview?.text ?? draft;
  const lock = state.enabled && !answer ? state.lock : undefined;
  const value = answer?.value ?? lock?.text ?? prompt;
  const inAnswer = answer != null;
  const answering = useEffectEvent(() => inAnswer);
  const writeDraft = useCallback((next: SetStateAction<string>) => {
    setInherited(null);
    setRestored(false);
    setPreview(null);
    setDraft(next);
  }, []);
  const [shownPreset, setShownPreset] = useState(preset);
  const box = useRef<HTMLTextAreaElement>(null);
  if (
    followServer &&
    !submitting &&
    (inherited !== "accepted" || !preset || preset !== initialReturn)
  )
    writeDraft(
      inherited === "refused" && !`\n${draft}\n`.includes(`\n${localDraft}\n`)
        ? mergeRestore(draft, localDraft)
        : draft,
    );
  const canRestore = !followServer && restored && draft !== "" && !submitting;
  if (canRestore && preset?.serverUnsent) {
    const alreadyPresent = `\n${draft}\n`.includes(`\n${preset.text}\n`);
    if (preset.text && !alreadyPresent) {
      const covers = `\n${preset.text}\n`.includes(`\n${draft}\n`);
      writeDraft(covers ? preset.text : mergeRestore(preset.text, draft));
    }
  }
  if (preset !== shownPreset) {
    setShownPreset(preset);
    if (preset && restored && draft) setPreview(null);
    else if (preset !== null && !followServer) {
      writeDraft((current) =>
        current.trim() === "" || current === shownPreset?.text
          ? preset.text
          : current,
      );
    }
  }

  useEffect(() => {
    const el = box.current;
    if (answering() || preset === null || el === null) return;
    if (preset.serverUnsent) {
      const active = document.activeElement;
      if (active === el) return;
      if (
        active?.closest(
          'input, textarea, select, iframe, [contenteditable]:not([contenteditable="false"]), [data-request-panel]',
        )
      )
        return;
      const overlay = active?.closest(
        '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
      );
      if (overlay && !overlay.contains(el)) return;
    }
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [preset]);
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (answering() || focusTick === 0 || el === null) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [focusTick]);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [stashNote, setStashNote] = useState<string | null>(null);
  const [pasteRefusal, setPasteRefusal] = useState<boolean | null>(null);
  if (pasteRefusal !== null && pasteRefusal !== inAnswer) setPasteRefusal(null);
  const [refusals, setRefusals] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const held = useRef<ComposerAttachment[]>([]);
  const urls = useRef(new Set<string>());
  const mounted = useRef(false);
  const [reads, setReads] = useState(0);
  const pending = sendPending || (!answer && !lock && submitting);
  useEffect(() => {
    void saved.inherited?.then((after) => {
      setInherited((state) =>
        state === null ? null : after === "" ? "accepted" : "refused",
      );
      if (after)
        setDraft((current) => (current === saved.initial ? after : current));
      setPreview(null);
      setSubmitting(false);
    });
  }, [saved]);
  const sending = useRef(false);
  const lastSent = useRef<{ text: string; items: ComposerAttachment[] } | null>(
    null,
  );
  const appliedRestore = useRef(restore?.id ?? null);

  useLayoutEffect(() => {
    mounted.current = true;
    const live = urls.current;
    return () => {
      mounted.current = false;
      for (const url of live) URL.revokeObjectURL(url);
      live.clear();
    };
  }, []);

  const commit = (next: ComposerAttachment[]) => {
    held.current = next;
    setAttachments(next);
  };

  const restoreFiles = useCallback((items: ComposerAttachment[]) => {
    const back = items.filter((a) => !held.current.some((h) => h.id === a.id));
    if (back.length > 0) {
      commit([
        ...back.map((a) => {
          const url =
            a.kind === "image"
              ? URL.createObjectURL(new Blob([a.bytes as BlobPart]))
              : null;
          if (url !== null) urls.current.add(url);
          return { ...a, url };
        }),
        ...held.current,
      ]);
    }
  }, []);

  useLayoutEffect(() => {
    restoreFiles(saved.takeFiles());
    let live = true;
    void saved.inherited?.then(() => {
      if (live) restoreFiles(saved.takeFiles());
    });
    return () => {
      live = false;
    };
  }, [saved, restoreFiles]);

  const receive = useCallback(
    (text: string) => {
      writeDraft((current) =>
        mergeReturn(text, followServer ? serverDraft : current),
      );
      restoreFiles(attachmentsToRestore(text, lastSent.current));
      setFocusTick((n) => n + 1);
    },
    [followServer, serverDraft, writeDraft, restoreFiles],
  );

  useLayoutEffect(() => saved.listen(receive), [saved, receive]);

  useEffect(() => {
    if (restore === null || restore.id === appliedRestore.current) return;
    appliedRestore.current = restore.id;
    saved.restore(restore.text);
  }, [restore, saved]);

  const drop = (ids: readonly string[]) => {
    const gone = held.current.filter((a) => ids.includes(a.id));
    for (const a of gone) {
      if (a.url === null) continue;
      URL.revokeObjectURL(a.url);
      urls.current.delete(a.url);
    }
    commit(held.current.filter((a) => !ids.includes(a.id)));
  };

  const recovery = state.enabled ? state.recovery : undefined;
  const [restoredSend, restoreSend] = useState<typeof recovery>();
  if (recovery && recovery !== restoredSend) {
    restoreSend(recovery);
    const after = saved.afterReload();
    writeDraft(recovery.stored ? after : mergeReturn(recovery.text, after));
  }
  useLayoutEffect(() => {
    if (!recovery) return;
    saved.edit(draft);
    if (recovery.stored) setAttachments((held.current = []));
    onStored?.();
  }, [recovery, saved, draft, onStored]);

  const addFiles = async (files: File[]) => {
    if (lock || !state.enabled || files.length === 0) return;
    if (answer) {
      answer.onFiles();
      return;
    }
    setReads((n) => n + 1);
    const read = await Promise.all(
      files.map(async (file) => {
        if (file.size > SESSION_ATTACHMENT_MAX_BYTES) {
          return {
            file,
            name: file.name,
            size: file.size,
            bytes: new Uint8Array(),
          };
        }
        try {
          return {
            file,
            name: file.name,
            size: file.size,
            bytes: new Uint8Array(await file.arrayBuffer()),
          };
        } catch {
          return null;
        }
      }),
    );
    if (!mounted.current) return;
    setReads((n) => n - 1);
    const unreadable = files
      .filter((_, i) => read[i] === null)
      .map((f) => unreadableRefusal(f.name));
    const { accepted, refusals: refused } = admitAttachments(
      held.current,
      read.filter((r) => r !== null),
    );
    const added = accepted.map((a): ComposerAttachment => {
      const url = a.kind === "image" ? URL.createObjectURL(a.file) : null;
      if (url !== null) urls.current.add(url);
      return {
        id: crypto.randomUUID(),
        name: a.name,
        size: a.size,
        kind: a.kind,
        bytes: a.bytes,
        url,
      };
    });
    if (added.length) {
      setStashNote(null);
      restoreSend(undefined);
    }
    commit([...held.current, ...added]);
    setRefusals([...unreadable, ...refused]);
  };

  const wasAnswer = useRef(false);
  const answerEnterHeld = useRef(false);
  const enterGuard = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (inAnswer || (prompt === "" && attachments.length === 0)) {
      enterGuard.current = null;
    } else if (wasAnswer.current) {
      enterGuard.current = prompt;
    } else if (enterGuard.current !== prompt) {
      enterGuard.current = null;
    }
    wasAnswer.current = inAnswer;
  }, [inAnswer, prompt, attachments.length]);

  const hasDraft =
    hasSendableContent(prompt, attachments.length) ||
    (inAnswer && hasSendableContent(value, 0));
  useEffect(() => {
    onDraftChange?.(hasDraft);
    return () => onDraftChange?.(false);
  }, [hasDraft, onDraftChange]);

  const menuId = useId();
  const [active, setActive] = useState(0);
  const [closedAt, setClosedAt] = useState<string | null>(null);
  const rows =
    state.enabled && !answer && !preview ? commandMenu(value, commands) : null;
  const commandOpen =
    !lock && rows !== null && rows.length > 0 && closedAt !== value;
  const [dismissedPath, setDismissedPath] = useState(false);
  const [caret, setCaret] = useState<number | null>(null);
  const [suffixLength, setSuffixLength] = useState(0);
  const mention =
    state.enabled &&
    !answer &&
    !preview &&
    !lock &&
    searchFiles &&
    caret !== null &&
    caret <= value.length &&
    !dismissedPath
      ? fileTrigger(value, caret, Math.max(caret, value.length - suffixLength))
      : null;
  const trigger = capabilities?.readsFileMentions === true ? mention : null;
  const query = trigger?.query;
  const start = trigger?.start;
  const request = useMemo(
    () =>
      query !== undefined && searchFiles ? { query, searchFiles, start } : null,
    [query, searchFiles, start],
  );
  const [result, setResult] = useState<{
    request: NonNullable<typeof request>;
    files: FileMention[] | null;
  } | null>(null);
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const finish = (files: FileMention[] | null) => {
        if (controller.signal.aborted) return;
        setActive(0);
        setResult({ request, files });
      };
      void request
        .searchFiles(request.query, controller.signal)
        .then(finish, () => finish(null));
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request]);
  const waitingForCommands = mention !== null && capabilities === undefined;
  const loading = request !== null && result?.request !== request;
  const files = result?.request === request ? result.files : undefined;
  const menuOpen = commandOpen || trigger !== null;
  const count = commandOpen ? rows.length : (files?.length ?? 0);
  const activeRow = count ? Math.min(active, count - 1) : 0;
  const nextCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (nextCaret.current === null) return;
    const at = nextCaret.current;
    nextCaret.current = null;
    box.current?.focus();
    box.current?.setSelectionRange(at, at);
  });
  const edit = (text: string) => {
    setStashNote(null);
    setPasteRefusal(null);
    enterGuard.current = null;
    saved.edit(
      onStored ? text : !text.trim() || text === preset?.text ? "" : text,
    );
    writeDraft(text);
  };
  const pickCommand = (item: CommandItem) => {
    edit(`/${item.name} `);
    setActive(0);
    box.current?.focus();
  };
  const pickFile = (item: FileMention) => {
    if (!trigger) return;
    const next = insertMention(value, trigger, item);
    nextCaret.current = next.caret;
    setCaret(next.caret);
    setSuffixLength(0);
    setActive(0);
    edit(next.text);
  };
  const refusal =
    answer || commandOpen ? null : draftRefusal(value, commands, runtime);
  const canSend =
    state.enabled &&
    !pending &&
    stop?.pending !== true &&
    refusal === null &&
    (answer ? hasSendableContent(value, 0) : lock ? !!lock.files : hasDraft);
  const steering =
    state.enabled &&
    state.canSteer &&
    stop &&
    !stop.pending &&
    !requestOpen &&
    !answer &&
    !lock &&
    hasDraft;
  const mode = useSendKey();
  const required = requiresModifier(mode, value);
  const sendHint = required ? modifier + "+Enter" : "Enter";
  const queueHint = modifier + (required ? "+Shift+Enter" : "+Enter");
  const send = (alternate: boolean) => {
    if (!canSend) return;
    setStashNote(null);
    setPasteRefusal(null);
    if (answer) {
      answer.onSubmit(value);
      return;
    }
    const clearSkipOnSuccess = (ok: boolean) => {
      if (!ok || !skipped) return;
      saved.saveStashedReturn("");
      setSkipped("");
      setShownPreset(offered);
    };
    if (lock?.files)
      return void onSend(lock.text, lock.files)
        .catch(() => false)
        .then(clearSkipOnSuccess);
    if (sending.current) return;
    restoreSend(undefined);
    sending.current = true;
    setSubmitting(true);
    const typed = value;
    const text = typed.trim() === "" ? "" : typed;
    const sent = attachments;
    const uploads = sent.map((a) => ({
      name: a.name,
      data: toBase64(a.bytes),
    }));
    const sentIds = sent.map((a) => a.id);
    lastSent.current = { text, items: sent };
    const keepDraft = !!onStored || (parkedNotice !== undefined && !preview);
    if (preview && draft && preset?.serverUnsent) saved.edit(draft);
    const settle = saved.begin(
      keepDraft,
      !!preview,
      onStored ? typed : undefined,
    );
    if (!keepDraft) writeDraft(preview ? (current) => current : "");
    if (!onStored) commit(held.current.filter((a) => !sentIds.includes(a.id)));

    const delivery = steering ? (alternate ? "queue" : "steer") : undefined;
    void onSend(text, uploads, delivery)
      .catch(() => false)
      .then(async (ok) => {
        const here = mounted.current;
        if (!ok && here && state.enabled) ok = (await state.wait?.()) ?? false;
        clearSkipOnSuccess(ok);
        if (
          !ok &&
          !mounted.current &&
          (!onStored || here || state.refused?.current)
        )
          saved.returnFiles(sent);
        const untouched = settle(ok);
        if (onStored) {
          if (ok) {
            const remaining = saved.remaining();
            if (remaining !== undefined) writeDraft(remaining);
            else setPreview(null);
            drop(sentIds);
            setRefusals([]);
            onStored();
          } else if (mounted.current) saved.refused(text);
          return;
        }
        setPreview(null);
        if (ok) {
          if (keepDraft && untouched && mounted.current)
            writeDraft((current) => (current === typed ? "" : current));
          for (const a of sent) {
            if (a.url === null) continue;
            URL.revokeObjectURL(a.url);
            urls.current.delete(a.url);
          }
          setRefusals([]);
          return;
        }
        if (!mounted.current) return;
        if (!keepDraft)
          writeDraft((current) =>
            current === "" ? typed : `${typed}\n${current}`,
          );
        commit([
          ...sent.filter((a) => !held.current.some((h) => h.id === a.id)),
          ...held.current,
        ]);
      })
      .finally(() => {
        sending.current = false;
        setSubmitting(false);
      });
  };

  const blocked = !state.enabled || !!lock || inAnswer || pending || reads > 0;
  const { entries, drawer, openDrawer, take, stash } = useComposerStash({
    prompt,
    attachments,
    blocked,
    draftKey,
    sending,
    box,
    preview: !!preview,
    setStashNote,
    clear: () => {
      setPasteRefusal(null);
      if (preview) setPreview(null);
      else {
        if (
          preset?.serverUnsent &&
          `\n${prompt}\n`.includes(`\n${preset.text}\n`)
        ) {
          saved.saveStashedReturn(preset.text);
          setSkipped(preset.text);
        }
        edit("");
      }
      drop(attachments.map((a) => a.id));
      setRefusals([]);
    },
    restore: (text, files) => {
      edit(text);
      restoreFiles(files);
      setRefusals([]);
      setFocusTick((n) => n + 1);
    },
  });
  useComposerRedirect(box, drawer, requestOpen, stash, addFiles, (text) => {
    const next = value + text;
    if (next.length > SESSION_INPUT_MAX) {
      setPasteRefusal(inAnswer);
      box.current?.focus();
      return;
    }
    setPasteRefusal(null);
    nextCaret.current = next.length;
    if (answer) {
      setStashNote(null);
      answer.onChange(next);
      return;
    }
    setCaret(next.length);
    setSuffixLength(0);
    setActive(0);
    setDismissedPath(false);
    edit(next);
  });
  const lockNote = modelLockNote(model?.disabledReason ?? null);
  const notice = lock
    ? lock.files
      ? "Dispatch did not answer, so this message is locked. Press Send to try the same message again."
      : "Dispatch did not answer, so this message is locked while the page asks if it was sent."
    : restoredSend?.hadFiles && !restoredSend.stored && !attachments.length
      ? "The attached files did not survive the reload. Attach them again before you send."
      : null;
  if (notice) feedback = { text: notice, error: true };
  const notes: Note[] = [
    ...(state.enabled
      ? [
          ...(refusal !== null ? [{ text: refusal, error: true }] : []),
          ...(pasteRefusal === inAnswer
            ? [
                {
                  text: "This message is too long. Shorten it and try again.",
                  error: true,
                },
              ]
            : []),
          ...(answer ? [] : refusals).map((text) => ({ text, error: true })),
          ...(stashNote && !answer ? [{ text: stashNote, error: true }] : []),
          ...(feedback !== null ? [feedback] : []),
          ...(lockNote !== null ? [{ text: lockNote, error: false }] : []),
        ]
      : []),
    ...(model?.note != null ? [model.note] : []),
    ...(account?.notes ?? []),
    ...(terminalError !== null ? [{ text: terminalError, error: true }] : []),
  ];

  const terminalOnly = notes.some((n) => n.text === TERMINAL_ONLY_REASON);

  return (
    <div className="relative flex flex-col gap-(--space-sm)">
      {!blocked && (
        <StashMenu
          entries={entries}
          open={drawer}
          onOpen={openDrawer}
          onTake={take}
        />
      )}
      {trigger && (
        <FileMenu
          id={menuId}
          files={files}
          loading={loading}
          activeIndex={activeRow}
          onPick={pickFile}
        />
      )}
      {commandOpen && (
        <CommandMenu
          id={menuId}
          items={rows}
          activeIndex={activeRow}
          onPick={pickCommand}
        />
      )}
      {parkedNotice && (
        <div role="status" className="text-sm text-muted-foreground">
          {parkedNotice}
        </div>
      )}
      {!state.enabled &&
        (state.permission ? (
          <Alert>
            <ShieldQuestion aria-hidden="true" />
            <AlertTitle className="line-clamp-none tracking-normal">
              {state.reason}
            </AlertTitle>
            <AlertDescription className="flex flex-col items-start gap-(--space-sm)">
              <span>
                Answer it in the terminal. Chat cannot answer prompts.
              </span>
              {onOpenTerminal && (
                <Button variant="secondary" size="sm" onClick={onOpenTerminal}>
                  <SquareTerminal aria-hidden="true" />
                  Open in terminal
                </Button>
              )}
            </AlertDescription>
          </Alert>
        ) : (
          <div className="text-sm text-muted-foreground">{state.reason}</div>
        ))}
      <div
        data-dragging={dragging}
        onDragOver={(e) => {
          if (!state.enabled || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(false);
          void addFiles(Array.from(e.dataTransfer.files));
        }}
        className="rounded-2xl border border-border bg-card has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-ring has-[textarea[aria-invalid=true]]:border-destructive data-[dragging=true]:outline-2 data-[dragging=true]:outline-offset-2 data-[dragging=true]:outline-ring data-[dragging=true]:outline-dashed"
      >
        <ComposerAttachmentStrip
          attachments={answer ? [] : attachments}
          onRemove={(id) => {
            if (!onStored || !(submitting || lock)) {
              setStashNote(null);
              drop([id]);
            }
          }}
        />
        <Textarea
          ref={box}
          data-composer=""
          data-send-key={mode}
          data-replaced-answer={answer?.replacingText ? "" : undefined}
          data-hidden-prompt={answer && prompt !== "" ? "" : undefined}
          data-has-attachments={
            attachments.length > 0 || reads > 0 || undefined
          }
          data-send-pending={submitting || undefined}
          value={value}
          readOnly={!!lock}
          onSelect={(e) => {
            if (!searchFiles) return;
            const el = e.currentTarget;
            const at =
              el.selectionStart === el.selectionEnd ? el.selectionStart : null;
            if (at !== caret) {
              setCaret(at);
              setActive(0);
              setDismissedPath(false);
            }
          }}
          onBlur={() => setCaret(null)}
          onChange={(e) => {
            if (lock) return;
            if (answer) {
              setPasteRefusal(null);
              setStashNote(null);
              return answer.onChange(e.target.value);
            }
            if (searchFiles) {
              const { value: text, selectionStart: at } = e.target;
              const token = fileTrigger(text, at, text.length);
              const tail = text.slice(at);
              if (!token) setSuffixLength(0);
              else if (value[token.start] !== "@" && value.endsWith(tail))
                setSuffixLength(tail.length);
              else if (!mention || mention.start !== token.start)
                setSuffixLength(0);
              setCaret(
                e.target.selectionStart === e.target.selectionEnd
                  ? e.target.selectionStart
                  : null,
              );
              setDismissedPath(false);
            }
            edit(e.target.value);
            setActive(0);
          }}
          onKeyUp={(e) => {
            if (e.key === "Enter") answerEnterHeld.current = false;
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)
              return;
            if (
              (e.ctrlKey || e.metaKey) &&
              !e.altKey &&
              !e.shiftKey &&
              e.key.toLowerCase() === "s"
            ) {
              e.preventDefault();
              if (!e.repeat) stash();
              return;
            }
            const intent =
              e.key === "Enter"
                ? submission(required, !!steering, {
                    mod: modifier === "⌘" ? e.metaKey : e.ctrlKey,
                    ctrlKey: e.ctrlKey,
                    metaKey: e.metaKey,
                    shiftKey: e.shiftKey,
                    altKey: e.altKey,
                  })
                : null;
            if (intent && inAnswer) answerEnterHeld.current = true;
            if (intent && e.repeat && answerEnterHeld.current) {
              e.preventDefault();
              return;
            }
            if (menuOpen || waitingForCommands) {
              const last = count - 1;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                if (!count) return;
                e.preventDefault();
                const step = e.key === "ArrowDown" ? 1 : -1;
                setActive(
                  activeRow + step < 0 ? last : (activeRow + step) % count,
                );
                return;
              }
              if (
                (count > 0 ||
                  ((loading || waitingForCommands) &&
                    globalThis.navigator?.onLine !== false)) &&
                ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab")
              ) {
                e.preventDefault();
                if (commandOpen) pickCommand(rows[activeRow]);
                else if (files?.length) pickFile(files[activeRow]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (commandOpen) setClosedAt(value);
                else setDismissedPath(true);
                return;
              }
            }
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              if (answer || lock || (onStored && submitting)) return;
              const next = stepHistory(
                prompts,
                preview,
                e.nativeEvent,
                e.currentTarget,
                menuOpen,
                (edge) => atVisualEdge(e.currentTarget, edge),
              );
              if (next !== undefined) {
                e.preventDefault();
                setPreview(next);
                setFocusTick((n) => n + 1);
                return;
              }
            }
            if (!intent) return;
            e.preventDefault();
            if (enterGuard.current !== null && canSend && !sending.current) {
              enterGuard.current = null;
              answerEnterHeld.current = true;
              return;
            }
            send(intent === "queue");
          }}
          onPaste={(e) => {
            if (lock) return e.preventDefault();
            const data = e.clipboardData;
            const files = Array.from(data.files);
            if (
              !pasteTakesFiles(
                Array.from(data.types),
                data.getData("text/plain"),
                files.length,
              )
            ) {
              return;
            }
            e.preventDefault();
            void addFiles(files);
          }}
          disabled={!state.enabled}
          aria-label={labels.label}
          aria-invalid={refusal !== null}
          role={menuOpen ? "combobox" : undefined}
          aria-expanded={menuOpen ? true : undefined}
          aria-controls={menuOpen ? menuId : undefined}
          aria-activedescendant={
            menuOpen && count > 0
              ? commandOptionId(menuId, activeRow)
              : undefined
          }
          placeholder={
            state.enabled ? (placeholder ?? labels.placeholder) : undefined
          }
          rows={1}
          maxLength={SESSION_INPUT_MAX}
          variant="bare"
          className="max-h-52 min-h-12 resize-none px-(--space-lg) pt-3.5 pb-(--space-sm) text-base leading-relaxed md:text-base"
        />
        {notes.length > 0 && (
          <div className="flex flex-col gap-(--space-xs) px-(--space-lg) pb-(--space-xs) wrap-anywhere">
            {notes.map((note, i) => (
              <div
                key={i}
                role={note.error ? "alert" : "status"}
                className={
                  note.error
                    ? "text-xs wrap-anywhere text-destructive-text"
                    : "text-xs text-muted-foreground"
                }
              >
                {note.text}
              </div>
            ))}
            {terminalOnly && onOpenTerminal && (
              <Button
                variant="secondary"
                size="sm"
                className="self-start"
                onClick={onOpenTerminal}
              >
                <SquareTerminal aria-hidden="true" />
                Open in terminal
              </Button>
            )}
          </div>
        )}
        <div
          className={cn(
            "flex min-w-0 gap-(--space-xs) px-(--space-sm) pb-(--space-sm)",
            controls === null ? "items-center" : "items-end",
          )}
        >
          <div
            className={cn(
              "flex min-w-0 flex-1 items-center gap-(--space-xs)",
              paired && "composer-pair",
              (controls !== null || account !== null) && "flex-wrap",
            )}
          >
            <ComposerAttachButton
              disabled={!!lock || !state.enabled}
              onPick={(files) => void addFiles(files)}
            />
            {controls}
            {account !== null && <ComposerAccountControl account={account} />}
            {model !== null && (
              <ComposerModelControl model={model} withStatus={paired} />
            )}
            {status !== null && (
              <span
                className={cn(
                  "flex overflow-hidden @max-sm/chat:[&>*>span:last-child]:sr-only",
                  paired
                    ? "-ml-(--composer-reserve) max-w-(--composer-padded) min-w-(--composer-status) grow basis-(--composer-status) @sm/chat:max-w-max @sm/chat:px-(--space-xs)"
                    : "min-w-0 px-(--space-xs)",
                )}
              >
                <SessionLamp
                  compact={paired}
                  label={status.label}
                  tone={status.tone}
                  pulse={status.tone === "neutral"}
                />
              </span>
            )}
            {hint !== null && (
              <span
                role="status"
                title={hint}
                className="min-w-0 truncate text-xs text-muted-foreground"
              >
                {hint}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-(--space-xs)">
            {terminal !== null && (
              <Button
                variant="ghost"
                size="sm"
                disabled={terminal.pending}
                onClick={terminal.onAction}
                aria-label={
                  terminal.action === "continue"
                    ? "Continue in terminal"
                    : "Back to chat"
                }
                title={
                  terminal.action === "continue"
                    ? "Continue in terminal"
                    : "Back to chat"
                }
              >
                {terminal.pending ? (
                  <Spinner aria-hidden={true} />
                ) : terminal.action === "continue" ? (
                  <SquareTerminal aria-hidden="true" />
                ) : (
                  <MessageSquare aria-hidden="true" />
                )}
                <span className="hidden @xl/chat:inline">
                  {terminal.action === "continue"
                    ? "Continue in terminal"
                    : "Back to chat"}
                </span>
              </Button>
            )}
            {stop !== null && (
              <StopButton
                pending={stop.pending}
                onStop={stop.onStop}
                shortcut={!requestOpen}
              />
            )}
            {(!stop || lock || steering) && (
              <Button
                variant="primary"
                size="icon-md"
                className="size-9 rounded-(--radius-pill) motion-safe:transition-all motion-safe:duration-(--motion-fast) motion-safe:hover:scale-105 motion-safe:active:scale-95"
                aria-label={steering ? "Steer message" : "Send"}
                title={
                  steering
                    ? `Click or press ${sendHint} to steer ${agent ?? "this turn"}. ${modifier}+click or ${queueHint} to queue.`
                    : `Press ${sendHint} to send`
                }
                aria-busy={pending || undefined}
                disabled={!canSend}
                onClick={(e) => send(modifier === "⌘" ? e.metaKey : e.ctrlKey)}
              >
                {pending ? (
                  <Spinner aria-hidden={true} />
                ) : (
                  <ArrowUp aria-hidden={true} />
                )}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function atVisualEdge(box: HTMLTextAreaElement, edge: "start" | "end") {
  const end = edge === "start" ? 0 : box.value.length;
  if (box.selectionStart === end) return true;
  const style = getComputedStyle(box);
  const mirror = document.createElement("div");
  const width =
    box.clientWidth -
    parseFloat(style.paddingLeft) -
    parseFloat(style.paddingRight);
  Object.assign(mirror.style, {
    position: "fixed",
    visibility: "hidden",
    pointerEvents: "none",
    top: "0",
    left: "0",
    width: width + "px",
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    wordSpacing: style.wordSpacing,
    whiteSpace: style.whiteSpace,
    overflowWrap: style.overflowWrap,
    wordBreak: style.wordBreak,
    tabSize: style.tabSize,
    direction: style.direction,
  });
  const text = document.createTextNode(box.value + "\u200b");
  mirror.append(text);
  document.body.append(mirror);
  try {
    const range = document.createRange();
    const row = (offset: number) => {
      range.setStart(text, offset);
      range.collapse(true);
      return range.getBoundingClientRect().top;
    };
    return (
      Math.abs(row(box.selectionStart) - row(end)) <
      parseFloat(style.lineHeight) / 2
    );
  } finally {
    mirror.remove();
  }
}
