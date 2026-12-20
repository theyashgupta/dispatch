const REPO_PART_RE = /^[A-Za-z0-9_.-]+$/;

/**
 * The `OWNER/NAME` that gh's repo option takes for a github.com remote URL, or null for any other.
 *
 * @remarks An SSH host alias or another host has no gh login under that name, so it gets null and
 * gh resolves the remote itself. `ssh.github.com` is GitHub's SSH over port 443 endpoint.
 */
export function repoOfRemote(url: string): string | null {
  const trimmed = url.trim();
  const match =
    /^(?!file:)[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?([^/]+)\/(.+)$/i.exec(
      trimmed,
    ) ?? /^(?:[^@/:]+@)?([^/:]+):(?!\/\/)(.+)$/.exec(trimmed);
  if (!match) return null;
  const host = (match[1] ?? "").replace(/:\d+$/, "").toLowerCase();
  if (host !== "github.com" && host !== "ssh.github.com") return null;
  const parts = (match[2] ?? "")
    .replace(/\/$/, "")
    .replace(/\.git$/, "")
    .split("/");
  if (parts.length !== 2 || !parts.every((p) => REPO_PART_RE.test(p))) {
    return null;
  }
  return parts.join("/");
}
