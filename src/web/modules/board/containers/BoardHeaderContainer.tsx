import { useRouteContext } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { PageHeaderActions } from "@/components/PageHeaderActions";
import { Button } from "@/components/ui/button";
import { openOverlay } from "@/components/ui/hooks/overlay-return";
import { useAppStore } from "@/components/ui/hooks/use-app-store";

export function BoardHeaderContainer() {
  const { appStore } = useRouteContext({ from: "__root__" });
  const board = useAppStore(appStore, (s) => s.board);
  return (
    <PageHeaderActions>
      <Button
        variant="primary"
        size="md"
        onClick={() =>
          openOverlay(appStore, () => appStore.openCreateTicket(board))
        }
      >
        <Plus aria-hidden="true" />
        New ticket
      </Button>
    </PageHeaderActions>
  );
}
