import type { ReactNode } from "react";

interface SettingsPagePanelProps {
  header: ReactNode;
  page: ReactNode;
}

export function SettingsPagePanel({ header, page }: SettingsPagePanelProps) {
  return (
    <>
      <div className="mx-auto flex w-full max-w-180 shrink-0 items-center gap-2 px-4 pt-2">
        {header}
      </div>
      {page}
    </>
  );
}
