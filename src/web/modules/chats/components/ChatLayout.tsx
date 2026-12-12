import type { ReactNode } from "react";

interface ChatLayoutProps {
  header: ReactNode;
  children: ReactNode;
}

export function ChatLayout({ header, children }: ChatLayoutProps) {
  return (
    <div className="flex min-h-0 flex-auto flex-col">
      {header}
      {children}
    </div>
  );
}
