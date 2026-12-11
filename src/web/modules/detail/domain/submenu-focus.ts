interface FocusEventLike {
  target: unknown;
  preventDefault(): void;
}

/**
 * Keep a submenu open when focus moves to the parent menu container.
 *
 * @remarks Radix focuses the parent menu when the pointer leaves the trigger and its direction check
 * fails, which happens when the pointer jumps from the trigger straight into a submenu that opened to
 * the left. Focus on a sibling item still closes the submenu.
 */
export function keepOpenOnParentMenuFocus(event: FocusEventLike): void {
  const target = event.target as { getAttribute?: unknown } | null;
  if (
    target != null &&
    typeof target.getAttribute === "function" &&
    (target as { getAttribute(name: string): string | null }).getAttribute(
      "role",
    ) === "menu"
  ) {
    event.preventDefault();
  }
}
