/** Copy text to the clipboard, refusing where the page has no clipboard (plain http). */
export function writeClipboard(text: string): Promise<void> {
  return globalThis.navigator?.clipboard
    ? navigator.clipboard.writeText(text)
    : Promise.reject(new Error("Clipboard unavailable over http"));
}
