/**
 * Whether a URL is a Linear-hosted upload asset.
 *
 * @remarks Exact hostname equality only (never a substring or suffix test), and https-only.
 */
export function isLinearUploadUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" && parsed.hostname === "uploads.linear.app"
  );
}
