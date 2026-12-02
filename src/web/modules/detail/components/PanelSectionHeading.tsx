import type { ReactNode } from "react";

export function PanelSectionHeading({ children }: { children: ReactNode }) {
  return (
    <span className="text-sm leading-(--line-label) font-medium text-muted-foreground">
      {children}
    </span>
  );
}
