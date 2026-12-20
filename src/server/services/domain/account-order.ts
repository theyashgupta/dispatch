export function isValidChainOrder(
  current: readonly string[],
  requested: readonly string[],
): boolean {
  return (
    requested.length === current.length &&
    new Set(requested).size === requested.length &&
    requested.every((id) => current.includes(id))
  );
}
