export const accountChoice = [
  "∷ Your organization may apply global configuration to Claude Code. These settings are centrally managed by your IT administrator.",
  "─".repeat(200),
  "  This session belongs to another account",
  "  Started as    first@example.com",
  "  Logged in as  second@example.com (Org)",
  "  ❯ Exit Claude Code",
  "    Change login",
  "    Copy to second@example.com (Org) and continue",
  "    Continue, and don't ask again for first@example.com → second@example.com (Org)",
  "  enter to confirm · esc to exit",
].join("\n");

export const accountConfirmation = [
  "? for shortcuts",
  "  Copy this session to team@example.com (Example Org)?",
  "  Continuing this conversation in a new account shares its history, including the files that Claude read, with that account. Its organization's admins may be able to read it.",
  "    Continue",
  "  ❯ Go Back",
  "  enter to confirm · esc to cancel",
].join("\n");

export const accountDialogs = { accountChoice, accountConfirmation };
