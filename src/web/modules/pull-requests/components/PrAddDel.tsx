interface PrAddDelProps {
  additions: number;
  deletions: number;
}

export function PrAddDel({ additions, deletions }: PrAddDelProps) {
  return (
    <span className="shrink-0 font-mono text-xs font-normal tabular-nums">
      <span className="text-(--status-ok)">+{additions}</span>{" "}
      <span className="text-destructive-text">-{deletions}</span>
    </span>
  );
}
