const privateName =
  /^(?:\.git|node_modules|\.env.*|\.direnv|\.htpasswd|\.ssh|\.aws|\.gnupg|\.netrc|\.npmrc|\.pypirc|\.docker|\.kube|\.pgpass|.*_(?:rsa|dsa|ecdsa|ed25519)(?!\.pub$)(?:[.~].*)?|.*\.(?:envrc|tfvars|tfstate.*|keytab|p8|p12|pfx|jks|keystore|ppk|kdbx|gpg|asc)|.*\.(?:key|pem)(?:[.~].*)?)$/i;
const sensitivePart =
  /(?:^|[._-])(?:env|credentials?|passwords?|secrets?|tokens?|(?:private|api|access|service[._-]?account)?[._-]?keys?|service[._-]?account)(?:$|[._-])/i;
const dataExtension =
  /\.(?:json|ya?ml|toml|txt|ini|cfg|conf|config|csv|xml|properties)$/i;

export function allowedPath(path: string, directory = false): boolean {
  if (/^[a-z]:|["'\\\p{Cc}\uFFFD]/iu.test(path)) return false;
  const parts = path.split("/");
  if (
    parts.some(
      (name) =>
        !name || name === "." || name === ".." || privateName.test(name),
    )
  )
    return false;
  const file = parts[parts.length - 1];
  if (directory) return true;
  if (/\.env(?:~|$|\.(?![cm]?[jt]sx?$))/i.test(file)) return false;
  const data = !file.slice(1).includes(".") || dataExtension.test(file);
  return !data || !sensitivePart.test(file);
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
