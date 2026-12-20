export function isHttpSrc(src: string): boolean {
  return /^https?:\/\//i.test(src);
}

export function isAppHref(href: string): boolean {
  return href.startsWith("#/");
}
