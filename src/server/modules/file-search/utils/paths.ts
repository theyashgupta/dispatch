const privateName =
  /^(?:\.git|node_modules|\.env.*|\.direnv|\.htpasswd|\.ssh|\.aws|\.gnupg|\.netrc|\.npmrc|\.pypirc|\.docker|\.kube|id_(?:rsa|dsa|ecdsa|ed25519).*|.*\.(?:pem|key|p8|p12|pfx|jks|keystore|ppk|kdbx|gpg|asc))$/i;
const sensitivePart =
  /(?:^|[._-])(?:env|credentials?|passwords?|secrets?|tokens?|(?:private|api|access|service[._-]?account)?[._-]?keys?|service[._-]?account)(?:$|[._-])/i;

export function allowedPath(path: string): boolean {
  return (
    !/^[a-z]:|["'\\\p{Cc}\uFFFD]/iu.test(path) &&
    path
      .split("/")
      .every(
        (name) =>
          name !== "" &&
          name !== "." &&
          name !== ".." &&
          !privateName.test(name) &&
          !sensitivePart.test(name),
      )
  );
}

/**
 * Prefer short paths with early matches and few gaps.
 * @remarks Adapted from T3 Code scoreSubsequenceMatch in searchRanking.ts.
 */
export function scorePath(value: string, query: string): number | null {
  if (!query) return 0;
  let first = -1;
  let next = 0;
  let gaps = 0;
  for (const char of query) {
    const index = value.indexOf(char, next);
    if (index < 0) return null;
    if (first === -1) first = index;
    else gaps += index - next;
    next = index + char.length;
  }
  const span = next - first - query.length;
  return (
    first * 2 + gaps * 3 + span + Math.min(64, value.length - query.length)
  );
}
