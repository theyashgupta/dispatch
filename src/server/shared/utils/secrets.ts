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

/** Scan each web password token once because several URL markers can share a long suffix. */
function hasUrlPassword(text: string) {
  if (!text.includes("://")) return false;
  const lastAt = text.lastIndexOf("@");
  if (lastAt < 0) return false;
  const urls = /(?:(?<![a-z0-9+.-])(https?|wss?))?:\/\/(?=([^:]*):)/gi;
  const webToken = /[^\s"`]+/y;
  let scannedUntil = 0;
  for (const url of text.matchAll(urls)) {
    const start = url.index + url[0].length + url[2].length + 1;
    if (start >= lastAt) break;
    if (!url[1]) return true;
    if (
      start < scannedUntil ||
      /^\d{1,5}[/?#]/.test(text.slice(start, start + 6))
    )
      continue;
    webToken.lastIndex = start;
    const token = webToken.exec(text);
    if (!token) continue;
    if (token[0].lastIndexOf("@") > 0) return true;
    scannedUntil = webToken.lastIndex;
  }
  return false;
}

/** Inspect each key and URL once so long runs of punctuation cannot cause repeated suffix scans. */
function hasCredential(text: string) {
  if (credentials.some((pattern) => pattern.test(text))) return true;
  if (hasMysqlPassword(text) || hasUrlPassword(text)) return true;
  for (const [key] of text.matchAll(
    /(?<![\w-])(?:api\s+key|[\w-]+)(?=["'`*]{0,4}\]?\s*[:=]\s*\S)/gi,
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

function randomRun(value: string) {
  if (
    value.length < 32 ||
    /^[a-f\d-]+$/i.test(value) ||
    !/[A-Z]/.test(value) ||
    !/[a-z]/.test(value) ||
    !/\d/.test(value)
  )
    return false;
  const classes = value.match(/[A-Z]+|[a-z]+|\d+|[+/=_-]+/g);
  const changes = (classes?.length ?? 0) - 1;
  return changes * 5 >= value.length * 2;
}

export function maskHistorySecrets(text: string) {
  return text.replace(
    /\\[nrt]|(?:\b|(?<=\\[nrt]))[a-z][a-z\d+.-]{0,31}:\/\/[^\s"'<>\\]+|[\w+/-]{30,}={0,2}/gi,
    (value, offset: number) => {
      const end = offset + value.length;
      if (
        value.includes("://") ||
        (value.includes("/") &&
          (/^\.\w/.test(text.slice(end, end + 2)) ||
            /^(?:\/|[a-z]+\/)[\w-]+\//i.test(value)))
      )
        return value;
      return randomRun(value) ? "[masked]" : value;
    },
  );
}
