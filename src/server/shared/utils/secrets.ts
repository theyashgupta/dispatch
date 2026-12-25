export function maskSecrets(text: string) {
  return text.replace(
    /[\w.+-]{1,128}@[\w.-]+\.[\w-]+|(?:\bBearer\s+|\b(?:sk-|gh[pousr]_|github_pat_|eyJ)|\b(?:[\w-]*token|api[_-]?key)\s*[:=]\s*)[\w./+=-]+/gi,
    "[masked]",
  );
}

const credentials = [
  /(?:gh[pousr]_|github_pat_|npm_|\bsk-|xox\w{0,12}-|AKIA|ASIA|AIza|glpat-|sk_live_|xapp-|eyJ)[\w./+=-]+/i,
  /\bBearer\s+\S|\bAuthorization\s*:\s*(?:Basic|token)\s+\S/i,
  /--(?:token|api[-_]?key|password|secret|client-secret)\s+\S|(?:^|\s)-u\s+[^\s:]*:\S/i,
  /BEGIN [A-Z0-9 ]{0,64}PRIVATE KEY(?: BLOCK)?/i,
];

const assignment =
  /token|api[_-]?key|passw(?:or)?d|pwd|secret|private[_-]?key|aws_access_key/i;

/** Check the arguments once per command because repeated MySQL mentions can otherwise rescan the same suffix. */
function hasMysqlPassword(text: string) {
  if (!text.includes("-p")) return false;
  for (const command of text.split(/[;&|\r\n]/)) {
    const mysql = /(?:^|[\s/])mysql(?=\s)/i.exec(command);
    if (mysql && /\s-p\S/.test(command.slice(mysql.index + mysql[0].length)))
      return true;
  }
  return false;
}

/** Inspect each key and URL once so long runs of punctuation cannot cause repeated suffix scans. */
export function containsSecret(text: string) {
  if (credentials.some((pattern) => pattern.test(text))) return true;
  if (hasMysqlPassword(text)) return true;
  for (const [key] of text.matchAll(
    /(?<![\w-])[\w-]+(?=\\?["']?\s*[:=]\s*\S)/g,
  )) {
    if (assignment.test(key)) return true;
  }
  if (!text.includes("://")) return false;
  for (const part of text.split(/\s+/)) {
    const scheme = part.indexOf("://");
    if (scheme < 0) continue;
    const separator = part.indexOf(":", scheme + 3);
    if (separator >= 0 && part.lastIndexOf("@") > separator + 1) return true;
  }
  return false;
}
