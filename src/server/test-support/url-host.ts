/** Fetch stubs must ignore host names in credentials, paths and query strings. */
export function urlHost(url: string | URL | Request): string {
  return new URL(url instanceof Request ? url.url : url).host;
}
