import type { ReactNode } from "react";

interface SettingsPagePanelProps {
  header: ReactNode;
  page: ReactNode;
  children?: ReactNode;
}

export function SettingsPagePanel({
  header,
  page,
  children,
}: SettingsPagePanelProps) {
  return (
    <>
      <div className="mx-auto flex w-full max-w-180 shrink-0 items-center gap-2 px-4 pt-2">
        {header}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {page}
        {children}
      </div>
    </>
  );
}
