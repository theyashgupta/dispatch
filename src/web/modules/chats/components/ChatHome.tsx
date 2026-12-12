import type { ReactNode } from "react";

interface ChatHomeProps {
  composer: ReactNode;
  children?: ReactNode;
}

export function ChatHome({ composer, children }: ChatHomeProps) {
  return (
    <div className="flex min-h-0 flex-auto flex-col items-center justify-center overflow-y-auto px-(--space-lg) py-(--space-xl)">
      <div className="flex w-full max-w-184 flex-col gap-(--space-lg)">
        <h2 className="text-center text-2xl font-semibold text-foreground">
          What do you want to work on?
        </h2>
        {composer}
        <p className="text-center text-xs text-muted-foreground">
          No worktree, no branch. Pick a folder to work in a repository.
        </p>
      </div>
      {children}
    </div>
  );
}
