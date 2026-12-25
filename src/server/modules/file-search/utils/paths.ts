const protectedFolder =
  /(?:^|\/)(?:\.git|node_modules|\.ssh|\.aws|\.kube|\.docker|\.gnupg|\.config\/gcloud|\.azure)(?:\/|$)/i;
const privateName =
  /^(?:\.env.*|\.direnv|\.htpasswd|[._]netrc.*|\.npmrc.*|\.pypirc|\.pgpass|.*\.(?:env|envrc|pem|key|tfvars|tfstate.*|keytab|p8|p12|pfx|jks|keystore|ppk|kdbx|gpg|asc)|.*_(?:rsa|dsa|ecdsa|ed25519))$/i;
const secretWord =
  /(?:^|[\s/._-])(?:env|(?:aws)?credentials?|passwords?|secrets?|tokens?|(?:private|api|access)?keys?|service[ ._-]?account)(?:$|[\s/._~-])/i;
const dataFile =
  /\.(?:json|ya?ml|toml|ini|txt|env|sh|conf|cfg|properties|xml|csv|enc)$/i;
const backup = /(?:[.-](?:bak|old|backup)|~| copy| \d+)+$/i;
const environment =
  /(?:^|\.)env[.-](?:local|prod|production|dev|development|staging|test)$/i;

export function deniedRoot(path: string): boolean {
  return protectedFolder.test(path);
}

export function allowedPath(path: string, directory = false): boolean {
  if (/^[a-z]:|["'\\\p{Cc}\uFFFD]/iu.test(path) || deniedRoot(path))
    return false;
  const parts = path.split("/").map((part) => part.replace(backup, ""));
  for (const name of parts) {
    if (
      !name ||
      name === "." ||
      name === ".." ||
      privateName.test(name) ||
      environment.test(name)
    )
      return false;
    if (
      /^id_(?:rsa|dsa|ecdsa|ed25519)/i.test(name) &&
      !name.toLowerCase().endsWith(".pub")
    )
      return false;
  }
  const file = parts[parts.length - 1];
  if (directory || (file.slice(1).includes(".") && !dataFile.test(file)))
    return true;
  return !secretWord.test(path.replace(/([a-z0-9])([A-Z])/g, "$1 $2"));
}
