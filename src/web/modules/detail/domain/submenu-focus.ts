interface FocusEventLike {
  target: unknown;
  preventDefault(): void;
}

/** Radix focuses the parent menu when the pointer leaves the trigger and its direction check fails. */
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
