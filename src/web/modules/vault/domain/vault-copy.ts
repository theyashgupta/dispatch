const UNREADABLE_COPY =
  "Dispatch can't read the vault folder. Restart Dispatch to reset its permissions, then try again.";

export function vaultAddErrorCopy(error: string): string {
  switch (error) {
    case "vault-unreadable":
      return UNREADABLE_COPY;
    case "invalid-name":
      return "Use uppercase letters, digits and underscores only, starting with a letter or underscore.";
    case "name-exists":
      return "A key with this name already exists.";
    case "invalid-purpose":
      return "Enter a one-line purpose.";
    default:
      return "Couldn't add key, try again.";
  }
}

export function vaultReadErrorCopy(
  which: "current" | "previous",
  error?: string,
): string {
  if (error === "forbidden")
    return "You can only view vault values on the Mac running Dispatch.";
  return which === "previous"
    ? "Couldn't load previous value, try again."
    : "Couldn't load the current value.";
}

export function vaultValueErrorCopy(error: string): string {
  switch (error) {
    case "vault-unreadable":
      return UNREADABLE_COPY;
    case "missing-value":
      return "Enter a value.";
    case "invalid-value":
      return "Value must be a single line, under 8KB.";
    case "not-found":
      return "This key no longer exists, reopen the page to retry.";
    default:
      return "Couldn't save value, try again.";
  }
}

export function vaultPurposeErrorCopy(error: string): string {
  switch (error) {
    case "vault-unreadable":
      return UNREADABLE_COPY;
    case "invalid-purpose":
      return "Enter a one-line purpose.";
    case "not-found":
      return "This key no longer exists, reopen the page to retry.";
    default:
      return "Couldn't update purpose, try again.";
  }
}
