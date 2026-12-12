import { useEffect, useLayoutEffect, useRef } from "react";
import type { PrRow } from "../../../../shared/pr-rows.js";
import {
  bindShortcuts,
  isEditableRole,
  resolveShortcut,
} from "../../../../shared/shortcuts.js";
import { MODAL_SELECTOR } from "@/components/ui/hooks/use-shortcuts";
import {
  PR_BACK_SHORTCUTS,
  PR_SHORTCUTS,
  nextCursorKey,
} from "@/modules/pull-requests/domain/pr-keys";

interface PrShortcutOptions {
  scopeId: string;
  rows: readonly PrRow[];
  cursor: PrRow | undefined;
  onCursorChange: (key: string) => void;
  onSelect: (row: PrRow) => void;
  ownsBody: boolean;
}

function rowElement(row: PrRow): HTMLElement | null {
  return document.getElementById(`pr-row-${row.key}`);
}

function isVisibleRow(row: PrRow): boolean {
  const el = rowElement(row);
  return el !== null && !el.closest("[inert]");
}

function moveCursor(
  { rows, cursor, onCursorChange }: PrShortcutOptions,
  step: 1 | -1,
): void {
  const reachable = new Set(rows.filter(isVisibleRow).map((row) => row.key));
  const key = nextCursorKey(
    rows.map((row) => row.key),
    reachable,
    cursor?.key ?? null,
    step,
  );
  if (key === null) return;
  onCursorChange(key);
  const el = document.getElementById(`pr-row-${key}`);
  el?.scrollIntoView({ block: "nearest" });
  el?.focus({ preventScroll: true });
}

function runsFor(options: PrShortcutOptions) {
  const { cursor, onSelect } = options;
  return {
    j: () => moveCursor(options, 1),
    k: () => moveCursor(options, -1),
    Enter: () => {
      if (cursor && isVisibleRow(cursor)) onSelect(cursor);
    },
  };
}

/**
 * Run the Pull requests page key handlers and the row cursor from one window listener.
 *
 * @remarks
 * The options live in a ref written in a layout effect, so a press right after a render sees the
 * new rows. A row element that is not in the DOM or sits in an inert group counts as hidden, and
 * `scopeId` names the element focus must sit in; the page body counts only while `ownsBody` is true.
 */
export function usePrShortcuts(options: PrShortcutOptions): void {
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });
  const { scopeId } = options;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (isEditableRole(target)) return;
      const scope = document.getElementById(scopeId);
      const binding = resolveShortcut(
        {
          key: event.key,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          altKey: event.altKey,
          target,
        },
        bindShortcuts(PR_SHORTCUTS, runsFor(optionsRef.current)),
        {
          modalOpen:
            document.querySelector('[role="dialog"], [role="alertdialog"]') !==
            null,
          menuOpen: false,
          inScope:
            target == null ||
            (target === document.body && optionsRef.current.ownsBody) ||
            (scope?.contains(target) ?? false),
        },
      );
      if (binding == null) return;
      event.preventDefault();
      binding.run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [scopeId]);
}

/**
 * Go back to the list on Escape after every other Escape handler had its turn.
 *
 * @remarks
 * The chat side panel listens on the window too, and the listener order follows the mount order. The back runs in a task after the dispatch, so it fires only when no listener
 * claimed the key with `preventDefault`.
 */
export function usePrBackKey(options: {
  scopeId: string;
  enabled: boolean;
  onBack: () => void;
}): void {
  const { scopeId, enabled } = options;
  const onBackRef = useRef(options.onBack);
  useLayoutEffect(() => {
    onBackRef.current = options.onBack;
  });
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (isEditableRole(target)) return;
      const binding = resolveShortcut(
        {
          key: event.key,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
          target,
        },
        bindShortcuts(PR_BACK_SHORTCUTS, {
          Escape: () => onBackRef.current(),
        }),
        {
          modalOpen: document.querySelector(MODAL_SELECTOR) !== null,
          menuOpen: false,
          inScope:
            target == null ||
            target === document.body ||
            (document.getElementById(scopeId)?.contains(target) ?? false),
        },
      );
      if (binding == null) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!event.defaultPrevented) binding.run();
      });
    };
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [scopeId, enabled]);
}

const LAYER_SELECTOR = "[data-radix-popper-content-wrapper]";
const CHAT_PANEL_SELECTOR = "aside[data-side-panel]";
const SHEET_SELECTOR = '[data-slot="sheet-content"]';

/**
 * Cancel the open comment edit on Escape, before the detail sheet and the back key see it.
 *
 * @remarks It listens in the window capture phase and marks the event handled, so the detail never
 * closes over an open draft. An open popover or menu, and the chat panel beside the detail, get the
 * key first; in the narrow sheet the sheet would close before the chat, so the edit still takes it.
 */
export function useEditEscape(enabled: boolean, onCancel: () => void): void {
  const onCancelRef = useRef(onCancel);
  useLayoutEffect(() => {
    onCancelRef.current = onCancel;
  });
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        document.querySelector(MODAL_SELECTOR) !== null ||
        document.querySelector(LAYER_SELECTOR) !== null ||
        (target?.closest(CHAT_PANEL_SELECTOR) != null &&
          target.closest(SHEET_SELECTOR) === null)
      ) {
        return;
      }
      event.preventDefault();
      onCancelRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled]);
}
