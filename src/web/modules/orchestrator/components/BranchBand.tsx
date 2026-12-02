import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Eyebrow } from "@/modules/orchestrator/components/Eyebrow";

interface BranchBandProps {
  id: string;
  label: string;
  count: number;
  children: ReactNode;
}

export function BranchBand({ id, label, count, children }: BranchBandProps) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-(--space-sm)">
      <div className="flex items-center gap-(--space-sm)">
        <Eyebrow as="h3" id={id}>
          {label}
        </Eyebrow>
        <Badge tone="neutral">{count}</Badge>
      </div>
      {count > 0 && (
        <ul className="m-0 flex list-none flex-col gap-(--space-sm) p-0">
          {children}
        </ul>
      )}
    </section>
  );
}
