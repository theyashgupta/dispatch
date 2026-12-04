import type { ReactNode } from "react";

interface SettingsPagePanelProps {
  page: ReactNode;
  children?: ReactNode;
}

export function SettingsPagePanel({ page, children }: SettingsPagePanelProps) {
  return (
    <div data-settings-page className="min-h-0 flex-1 overflow-y-auto">
      {page}
      {children}
    </div>
  );
}
