const protectedFolder =
  /(?:^|\/)(?:\.git|node_modules|\.ssh|\.aws|\.kube|\.docker|\.gnupg|\.config\/gcloud|\.azure)(?:\/|$)/i;
const privateName =
  /^(?:\.direnv|\.htpasswd|[._]netrc.*|\.npmrc.*|\.pypirc|\.pgpass|.*\.(?:envrc|tfvars|tfstate.*|keytab|p8|p12|pfx|jks|keystore|ppk|kdbx|gpg|asc))$/i;
const sourceFile =
  /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|cs|c|cpp|h|hpp|rb|swift|dart|php|scala|lua|css|scss|less|vue|svelte)$/i;
const privateMarker = /\.(?:env|pem|key)(?:$|[._ ~-])/i;
const privateKey = /_(?:rsa|dsa|ecdsa|ed25519)(?:$|[._ ~-])/i;
const secretWord =
  /(?:^|[\s._-])(?:env|(?:aws)?credentials?|passwords?|secrets?|tokens?|(?:private|api|access)?keys?|service[ ._-]?account)(?:$|[\s._~-])/i;
const secretFolder = /^(?:credentials|(?:.*[ ._-])?secrets)$/i;
const dataFile =
  /\.(?:json|ya?ml|toml|ini|txt|env|sh|conf|cfg|properties|xml|csv|enc|db|plist|ps1)$/i;
const backup = /(?:[.-](?:bak|old|backup|orig)|~| copy| \d+)+$/i;
const environment =
  /^env[./-](?:local|prod|production|dev|development|staging|test)$/i;

export function deniedRoot(path: string): boolean {
  return protectedFolder.test(path);
}

function privatePart(name: string): boolean {
  if (/^\.env/i.test(name)) return true;
  if (!name || name === "." || name === ".." || privateName.test(name))
    return true;
  if (/^id_(?:rsa|dsa|ecdsa|ed25519)/i.test(name)) return !/\.pub$/i.test(name);
  if (sourceFile.test(name)) return false;
  return (
    privateMarker.test(name) ||
    environment.test(name) ||
    (privateKey.test(name) && !/\.pub$/i.test(name))
  );
}

export function allowedPath(path: string, directory = false): boolean {
  if (/^[a-z]:|["'\\\p{Cc}\uFFFD]/iu.test(path) || deniedRoot(path))
    return false;
  const parts = path.split("/").map((part) => part.replace(backup, ""));
  if (parts.some(privatePart)) return false;
  const file = parts[parts.length - 1];
  if (directory || (file.slice(1).includes(".") && !dataFile.test(file)))
    return true;
  const folders = parts.slice(0, -1);
  if (folders.some((name) => secretFolder.test(name))) return false;
  const parent = folders.at(-1);
  if (parent) {
    if (environment.test(parent + "/" + file)) return false;
    if (/^auth[._-]tokens?$/i.test(parent) && /\.(?:cfg|conf)$/i.test(file))
      return false;
    if (
      backup.test(path) &&
      /^(?:api[._-])?keys$/i.test(parent) &&
      /\.(?:enc|sh)$/i.test(file)
    )
      return false;
  }
  return !secretWord.test(file.replace(/([a-z0-9])([A-Z])/g, "$1 $2"));
}
