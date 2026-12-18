import { Button } from "@/components/ui/button";

interface StaleTabBarProps {
  draft: boolean;
  onReload: () => void;
}

export function StaleTabBar({ draft, onReload }: StaleTabBarProps) {
  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-between gap-2 border-b bg-card px-4 py-2 text-sm"
    >
      <span>
        Dispatch was updated.{" "}
        {draft && "Send or clear your draft. Then the tab reloads."}
      </span>
      <Button size="md" onClick={onReload}>
        Reload
      </Button>
    </div>
  );
}
