/** True when `text` holds a byte the shell's line editor interprets, except newline, which an open quote carries onto a continuation prompt as ordinary text. */
export function hasControlByte(text: string): boolean {
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if ((code < 0x20 && ch !== "\n") || code === 0x7f) return true;
  }
  return false;
}
