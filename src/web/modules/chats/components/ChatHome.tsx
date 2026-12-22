import type { ReactNode } from "react";

interface ChatHomeProps {
  note: string;
  composer: ReactNode;
  children?: ReactNode;
}

export function ChatHome({ composer, note, children }: ChatHomeProps) {
  return (
    <div className="flex min-h-0 flex-auto flex-col items-center justify-center overflow-y-auto px-(--space-lg) py-(--space-xl) max-md:pb-(--space-md)">
      <div className="flex w-full max-w-184 flex-col gap-(--space-lg) max-md:flex-auto">
        <h2 className="text-center text-2xl font-semibold text-foreground max-md:my-auto">
          What do you want to work on?
        </h2>
        {composer}
        <p className="text-center text-xs wrap-anywhere text-muted-foreground">
          {note}
        </p>
      </div>
      {children}
    </div>
  );
}
