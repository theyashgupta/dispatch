import { shortcutClaimed } from "@/components/ui/hooks/use-shortcuts";
import { pasteTakesFiles } from "../../../shared/composer-attachments.js";
import {
  useSyncExternalStore,
  useEffect,
  useEffectEvent,
  type RefObject,
} from "react";

export function sendMode(value: string | null) {
  return value === "mod-enter" || value === "mod-enter-multiline"
    ? value
    : "enter";
}
type Mode = ReturnType<typeof sendMode>;
export const modifier = /Mac|iPhone|iPad/.test(
  globalThis.navigator?.platform ?? "",
)
  ? "⌘"
  : "Ctrl";

function subscribe(refresh: () => void) {
  const tab = window;
  tab.addEventListener("storage", refresh);
  tab.addEventListener("dsp.chat-settings", refresh);
  return () => {
    tab.removeEventListener("storage", refresh);
    tab.removeEventListener("dsp.chat-settings", refresh);
  };
}

export function notifyChatStorage() {
  window.dispatchEvent(new Event("dsp.chat-settings"));
}

export function useChatStorage(key: string) {
  return useSyncExternalStore(
    subscribe,
    () => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    () => null,
  );
}

export function useSendKey() {
  return sendMode(useChatStorage("dsp.sendKey"));
}

/** A pasted line break changes the shortcut immediately.
 * @remarks Adapted from T3 Code composerRequiresModifier.
 */
export function requiresModifier(mode: Mode, text: string) {
  return (
    mode === "mod-enter" ||
    (mode === "mod-enter-multiline" && /[\r\n]/.test(text))
  );
}

interface Key {
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

/** Reserve the alternate chord for a running turn.
 * @remarks Adapted from T3 Code composerSubmissionIntentForKey and resolveShortcutForComposerModifier.
 */
export function submission(
  required: boolean,
  steering: boolean,
  key: Key & { mod: boolean },
) {
  if (key.isComposing || key.keyCode === 229 || key.altKey) return null;
  if (steering && key.mod && !!key.shiftKey === required) return "queue";
  if (key.shiftKey || (required && !key.mod && !key.ctrlKey && !key.metaKey))
    return null;
  return "send";
}

/** A request keeps its number shortcuts even after the panel loses focus.
 * @remarks Adapted from T3 Code shouldTypeToFocusComposer.
 */
export function redirectsKey(event: Key & { key: string }, request: boolean) {
  return (
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    /^.$/u.test(event.key) &&
    !(request && /^[1-9]$/.test(event.key))
  );
}

const layers =
  'dialog[open],[role="alertdialog"],[role="dialog"]:not([data-slot="sheet-content"]),[role="menu"],[role="listbox"],[data-slot="popover-content"]';
const controls =
  'input,textarea,select,button,a[href],summary,iframe,[contenteditable]:not([contenteditable="false"]),audio[controls],video[controls],[data-request-panel],[data-terminal],.xterm,[role="application"],[role="textbox"],[role="combobox"],[role="button"],[role="link"],[role="checkbox"],[role="menuitem"],[role="option"],[role="radio"],[role="switch"],[role="tab"]';

/** A sheet can itself host the chat, while a separate overlay owns all input.
 * @remarks Adapted from T3 Code shouldRedirectInputToComposer.
 */
function ownsInput(event: Event, root: HTMLElement) {
  if (
    event.defaultPrevented ||
    !root.getClientRects().length ||
    root.closest('[inert],[aria-hidden="true"]')
  )
    return false;
  const sheet = document.querySelector(
    '[data-slot="sheet-content"][data-state="open"]',
  );
  if (sheet && !sheet.contains(root)) return false;
  const overlay = document.querySelector(
    'aside[data-side-panel="overlay"]:not([inert])',
  );
  if (overlay && !overlay.contains(root)) return false;
  if (document.querySelector(layers)) return false;
  return ![event.target, document.activeElement].some(
    (el) => el instanceof Element && el.closest(controls),
  );
}
/** Route stray input through the same editing and file admission paths as direct input.
 * @remarks Adapted from T3 Code usePasteToFocusComposer and composerFocusRedirect.
 */
export function useComposerRedirect(
  box: RefObject<HTMLTextAreaElement | null>,
  blocked: boolean,
  requestOpen: boolean,
  stash: () => void,
  addFiles: (files: File[]) => Promise<void>,
  append: (text: string) => void,
) {
  const redirect = useEffectEvent((event: KeyboardEvent | ClipboardEvent) => {
    const field = box.current;
    if (
      !field ||
      field.disabled ||
      field.readOnly ||
      blocked ||
      event.target === field ||
      !ownsInput(event, field)
    )
      return;
    let text: string;
    if ("key" in event) {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "s"
      ) {
        if (!event.isComposing && event.keyCode !== 229) {
          event.preventDefault();
          if (!event.repeat) stash();
        }
        return;
      }
      if (!redirectsKey(event, requestOpen) || shortcutClaimed(event)) return;
      text = event.key;
    } else {
      const data = event.clipboardData;
      if (!data) return;
      text = data.getData("text/plain");
      if (pasteTakesFiles(Array.from(data.types), text, data.files.length)) {
        event.preventDefault();
        event.stopPropagation();
        field.focus();
        void addFiles(Array.from(data.files));
        return;
      }
    }
    if (!text) return;
    event.preventDefault();
    event.stopPropagation();
    append(text.replace(/\r\n?/g, "\n"));
  });
  useEffect(() => {
    const tab = window;
    const handle = (event: KeyboardEvent | ClipboardEvent) => redirect(event);
    tab.addEventListener("keydown", handle, true);
    tab.addEventListener("paste", handle, true);
    return () => {
      tab.removeEventListener("keydown", handle, true);
      tab.removeEventListener("paste", handle, true);
    };
  }, []);
}
