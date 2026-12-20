export function parseExpandedPreference(raw: unknown): boolean {
  return raw === true;
}

/**
 * Whether the panel shows maximized.
 *
 * @remarks The choice is remembered across cards, so it applies only where the maximize control shows: a card with a session to look at, in the overlay panel.
 */
export function panelExpanded(input: {
  preference: boolean;
  chatFocus: boolean;
  docked: boolean;
  takeover: boolean;
}): boolean {
  return (
    input.preference && input.chatFocus && !input.docked && !input.takeover
  );
}

/**
 * Whether the chat chrome folds into two rows.
 *
 * @remarks Every size folds, the overlay panel included, so no panel stacks more than two rows above the conversation.
 */
export function compactChatChrome(input: {
  showSessionTabs: boolean;
  ready: boolean;
}): boolean {
  return input.showSessionTabs && input.ready;
}
