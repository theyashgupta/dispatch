import type { ReactNode } from "react";

interface ModalActionsProps {
  children: ReactNode;
}

export function ModalActions({ children }: ModalActionsProps) {
  return (
    <div className="px-6 pb-6">
      <div className="flex flex-wrap justify-end gap-2">{children}</div>
    </div>
  );
}
