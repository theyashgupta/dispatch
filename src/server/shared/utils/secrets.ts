export function maskSecrets(text: string) {
  return text.replace(
    /[\w.+-]{1,128}@[\w.-]+\.[\w-]+|(?:\bBearer\s+|\b(?:sk-|gh[pousr]_|github_pat_|eyJ)|\b(?:[\w-]*token|api[_-]?key)\s*[:=]\s*)[\w./+=-]+/gi,
    "[masked]",
  );
}

const credentials = [
  /(?:gh[pousr]_|github_pat_|npm_|(?:\b|_)sk-|xox\w{0,12}-|AKIA|ASIA|AIza|glpat-|sk_live_|xapp-|eyJ)[\w./+=-]+/i,
  /\bBearer\s+\S|\bAuthorization["']?\s*[:,=]\s*["']?(?:Basic|token)\s+\S/i,
  /--(?:(?:access-|auth-)?token|api[-_]?key|password|secret|client-secret)(?:\s+|["']\s*,\s*["'])\S|(?:^|\s)(?:-u|--user)\s+[^\s:]*:\S/i,
  /BEGIN [A-Z0-9 ]{0,64}PRIVATE KEY(?: BLOCK)?/i,
];

const assignment =
  /token|api[\s_-]*key|passw(?:or)?d|pwd|secret|private[_-]?key|aws_access_key/i;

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

/** Find each password boundary once because a password can be arbitrarily long. */
function hasUrlPassword(text: string) {
  if (!text.includes("://")) return false;
  const lastAt = text.lastIndexOf("@");
  if (lastAt < 0) return false;
  for (const token of text.matchAll(/[^\s"`]+/g)) {
    const part = token[0];
    if (!part.includes("://")) continue;
    const webEnd = part.lastIndexOf("@");
    const urls = /(?:(?<![a-z0-9+.-])(https?|wss?))?:\/\/(?=([^:]*):)/gi;
    for (const url of part.matchAll(urls)) {
      const start = url.index + url[0].length + url[2].length + 1;
      if (!url[1]) {
        if (token.index + start < lastAt) return true;
      } else if (
        start < webEnd &&
        !/^\d{1,5}[/?#]/.test(part.slice(start, start + 6))
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Inspect each key and URL once so long runs of punctuation cannot cause repeated suffix scans. */
function hasCredential(text: string) {
  if (credentials.some((pattern) => pattern.test(text))) return true;
  if (hasMysqlPassword(text) || hasUrlPassword(text)) return true;
  for (const [key] of text.matchAll(
    /(?<![\w-])(?:api\s+key|[\w-]+)(?=(?:["'`]\]?|\*\*)?\s*[:=]\s*\S)/gi,
  )) {
    if (assignment.test(key)) return true;
  }
  return false;
}

function scanEscaped(text: string) {
  if (hasCredential(text)) return true;
  if (!text.includes("\\")) return false;
  const plain = text.replace(/\\[nrt]|\\/g, (escape) =>
    escape.length === 2 ? " " : "",
  );
  return hasCredential(plain);
}

export function containsSecret(text: string) {
  if (scanEscaped(text)) return true;
  const joined = text.replace(/[\r\n\u2028\u2029]/g, "");
  return joined !== text && scanEscaped(joined);
}
