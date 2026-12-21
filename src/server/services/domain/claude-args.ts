/**
 * Split a user-entered CLI-arguments string into argv tokens for spawning `claude`, honoring single/double-quoted segments so a flag value containing spaces survives as one token.
 *
 * @remarks This is whitespace/quote tokenizing only, never shell interpretation, and control bytes are rejected by `claude-launch.ts#shellQuote` and at the Settings route. The tokens are later single-quoted by `claude-launch.ts#shellQuote` before being typed into the login shell, so no globbing, `$VAR` expansion, or `;`/`&&` chaining can occur. An unmatched quote is tolerated because a launch must never hard-fail on a stray quote typed into Settings.
 */
export function parseClaudeArgs(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let inToken = false;

  for (const ch of raw) {
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = "";
        inToken = false;
      }
      continue;
    }
    current += ch;
    inToken = true;
  }
  if (inToken) tokens.push(current);

  return tokens;
}
