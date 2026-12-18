/**
 * Quote argv tokens into one POSIX shell command line where every token survives as exactly one
 * literal argument, refusing any token that carries a control byte.
 *
 * @remarks Single quotes neutralise every shell PARSER metacharacter, but the line is typed
 * through the shell's line editor, which acts on control bytes (`\x15` erases the line,
 * `\x04` ends the shell, a TAB completes) before the parser ever sees the quotes; no quoting
 * survives that, so such tokens are rejected rather than mangled. Measured in sh, bash and zsh.
 * @see docs/ARCHITECTURE.md#tmux-invocations
 */
export function shellQuote(tokens: string[]): string {
  if (tokens.some(hasControlByte)) {
    throw new Error("launch argument contains a control character");
  }
  return tokens.map((t) => `'${t.replace(/'/g, `'\\''`)}'`).join(" ");
}

/**
 * Build the shell line that points a running shell at an account config dir.
 *
 * @remarks An undefined `configDir` points the shell back at the home login. The folder is quoted by
 * {@link shellQuote}, so a control byte throws instead of reaching the line editor.
 */
export function accountEnvLine(configDir: string | undefined): string {
  return configDir === undefined
    ? "unset CLAUDE_CONFIG_DIR"
    : `export CLAUDE_CONFIG_DIR=${shellQuote([configDir])}`;
}

/**
 * True when `text` holds a byte the shell's line editor interprets: a C0 control or DEL, except
 * newline, which an open quote carries onto a continuation prompt as ordinary text.
 */
export function hasControlByte(text: string): boolean {
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if ((code < 0x20 && ch !== "\n") || code === 0x7f) return true;
  }
  return false;
}
