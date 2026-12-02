export function PageHeaderCount({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="text-sm font-medium text-muted-foreground">{count}</span>
  );
}
