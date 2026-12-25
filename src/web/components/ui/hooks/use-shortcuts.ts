import { useEffect, useLayoutEffect, useRef } from "react";
import {
  resolveShortcut,
  type ShortcutBinding,
} from "../../../../shared/shortcuts.js";

const EDITABLE_SELECTOR =
  '[role="combobox"], [role="listbox"], [role="checkbox"], [contenteditable="true"]';

export const MODAL_SELECTOR =
  '[aria-modal="true"], [data-slot="dialog-content"], [data-slot="alert-dialog-content"]';

type MatchShortcut = (
  event: KeyboardEvent,
) => ShortcutBinding | null | undefined;
const matchers = new Set<MatchShortcut>();

/** Capture needs the same live scope and bindings as the later window listener. */
export function shortcutClaimed(event: KeyboardEvent) {
  for (const match of matchers) if (match(event)) return true;
  return false;
}

export function listenForShortcuts(match: MatchShortcut) {
  const tab = window;
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    const binding = match(event);
    if (!binding) return;
    event.preventDefault();
    binding.run();
  };
  matchers.add(match);
  tab.addEventListener("keydown", onKey);
  return () => {
    matchers.delete(match);
    tab.removeEventListener("keydown", onKey);
  };
}

export function shortcutScope(
  inside: boolean,
  target: { closest: (selector: string) => object | null } | null,
  portal?: string,
) {
  return inside || (portal !== undefined && target?.closest(portal) != null);
}

/**
 * Fire key bindings from one window listener.
 *
 * @remarks The bindings live in a ref, written in a layout effect so a press right after a render sees the new rows. A modal is any `aria-modal` element or Radix Dialog or AlertDialog found in the DOM, so a dialog in its exit animation still blocks keys, and a Sheet does not count. `scopeId` names the element focus must sit in, body included.
 */
export function useShortcuts(
  bindings: readonly ShortcutBinding[],
  options: {
    menuOpen: boolean;
    scopeId: string;
    modifierPortal?: string;
    enabled?: boolean;
  },
): void {
  const { menuOpen, scopeId, modifierPortal, enabled = true } = options;
  const bindingsRef = useRef(bindings);
  useLayoutEffect(() => {
    bindingsRef.current = bindings;
  });
  useEffect(() => {
    return listenForShortcuts((event) => {
      if (!enabled) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (
        !event.metaKey &&
        !event.ctrlKey &&
        target?.closest(EDITABLE_SELECTOR) != null
      ) {
        return;
      }
      const scope = document.getElementById(scopeId);
      const inScope =
        target == null ||
        target === document.body ||
        (scope?.contains(target) ?? false);
      return resolveShortcut(
        {
          key: event.key,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
          target,
        },
        bindingsRef.current,
        {
          modalOpen: document.querySelector(MODAL_SELECTOR) != null,
          menuOpen,
          inScope: shortcutScope(
            inScope,
            target,
            event.metaKey || event.ctrlKey ? modifierPortal : undefined,
          ),
        },
      );
    });
  }, [menuOpen, scopeId, modifierPortal, enabled]);
}
