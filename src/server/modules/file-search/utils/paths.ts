const protectedFolder =
  /(?:^|\/)(?:\.git|node_modules|\.ssh|\.aws|\.kube|\.docker|\.gnupg|\.config\/gcloud|\.azure)(?:\/|$)/i;
const privateName =
  /^(?:\.env.*|\.direnv|\.htpasswd|[._]netrc.*|\.npmrc.*|\.pypirc|\.pgpass|.*\.(?:envrc|tfvars|tfstate.*|keytab|p8|p12|pfx|jks|keystore|ppk|kdbx|gpg|asc))$/i;
const sensitivePart =
  /(?:^|[._-])(?:env|credentials?|passwords?|secrets?|tokens?|(?:private|api|access|service[._-]?account)?[._-]?keys?|service[._-]?account)(?:$|[._~-])/i;
const sourceExtension =
  /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|cs|c|cpp|h|hpp|rb|swift|css|scss|vue|svelte)$/i;
const keyName = /(?:_(?:rsa|dsa|ecdsa|ed25519)|\.(?:key|pem)(?:$|[.~]))/i;
const environmentName = /(?:^|\.)env(?:[.~-]|$)/i;

export function deniedRoot(path: string): boolean {
  return protectedFolder.test(path);
}

function privatePart(name: string, directory: boolean) {
  if (!name || name === "." || name === ".." || privateName.test(name))
    return true;
  if (/^id_(?:rsa|dsa|ecdsa|ed25519)/i.test(name)) return !/\.pub$/i.test(name);
  if (!directory && sourceExtension.test(name)) return false;
  if (environmentName.test(name)) return true;
  if (keyName.test(name) && !name.toLowerCase().endsWith(".pub")) return true;
  return directory
    ? /^(?:credentials?|secrets?)$/i.test(name)
    : sensitivePart.test(name);
}

export function allowedPath(path: string, directory = false): boolean {
  if (/^[a-z]:|["'\\\p{Cc}\uFFFD]/iu.test(path) || deniedRoot(path))
    return false;
  const parts = path.split("/");
  return !parts.some((name, i) =>
    privatePart(name, directory || i < parts.length - 1),
  );
}
