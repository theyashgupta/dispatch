import type { ReactNode } from "react";

interface PageColumnProps {
  children: ReactNode;
}

export function PageColumn({ children }: PageColumnProps) {
  return (
    <div className="scroll-stable-y min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-180 flex-col gap-4 p-4 in-data-settings-page:mx-0 in-data-settings-page:max-w-160 in-data-settings-page:px-5 in-data-settings-page:pt-7 md:in-data-settings-page:px-9">
        {children}
      </div>
    </div>
  );
}
