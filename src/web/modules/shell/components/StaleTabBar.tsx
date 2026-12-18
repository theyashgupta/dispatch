import { Button } from "@/components/ui/button";

interface StaleTabBarProps {
  draft: boolean;
  dialog?: boolean;
  onReload: () => void;
}

export function StaleTabBar({ draft, dialog, onReload }: StaleTabBarProps) {
  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-between gap-2 border-b bg-card px-4 py-2 text-sm"
    >
      <span>
        Dispatch was updated.{" "}
        {dialog
          ? "Close the dialog to reload."
          : draft && "Send or clear your draft. Then the tab reloads."}
      </span>
      {!dialog && (
        <Button size="md" onClick={onReload}>
          {draft ? "Go to draft" : "Reload"}
        </Button>
      )}
    </div>
  );
}
