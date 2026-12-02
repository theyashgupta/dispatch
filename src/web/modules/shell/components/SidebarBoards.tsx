import { ChevronDownIcon, PlusIcon } from "lucide-react";
import type { BoardKey } from "../../../../shared/types.js";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import type { SwitcherItem } from "@/modules/shell/domain/board-switcher";
import type { SidebarOrchestrator } from "@/modules/shell/domain/sidebar-orchestrator";
import { BOARD_ROW_CLASS, SidebarBoardRow } from "./SidebarBoardRow";
import { SidebarOrchestratorRow } from "./SidebarOrchestratorRow";

export interface SidebarBoardsData {
  items: readonly SwitcherItem[] | null;
  failed: boolean;
  staleLabel: string | null;
  onOpenBoard: (key: BoardKey) => void;
  onCreate: () => void;
  onRetry: () => void;
  orchestrator: SidebarOrchestrator | null;
  orchestratorActive: boolean;
  onOpenOrchestrator: () => void;
}

interface SidebarBoardsProps extends SidebarBoardsData {
  tinted: boolean;
}

export function SidebarBoards({
  items,
  failed,
  staleLabel,
  onOpenBoard,
  onCreate,
  onRetry,
  orchestrator,
  orchestratorActive,
  onOpenOrchestrator,
  tinted,
}: SidebarBoardsProps) {
  return (
    <Collapsible defaultOpen asChild>
      <SidebarGroup className="p-0">
        <CollapsibleTrigger asChild>
          <SidebarGroupLabel asChild>
            <button
              type="button"
              className="h-auto w-full justify-between rounded-none pt-2 pb-1 font-medium text-muted-foreground [&[data-state=closed]>svg]:-rotate-90"
            >
              Boards
              <ChevronDownIcon aria-hidden="true" />
            </button>
          </SidebarGroupLabel>
        </CollapsibleTrigger>
        <CollapsibleContent>
          {items === null ? (
            failed ? (
              <div className="flex flex-col items-start gap-1 px-2 pb-1">
                <p className="m-0 text-xs text-muted-foreground">
                  Boards did not load.
                </p>
                <Button variant="secondary" size="sm" onClick={onRetry}>
                  Try again
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-1" aria-hidden="true">
                <Skeleton className="h-8" />
                <Skeleton className="h-8" />
              </div>
            )
          ) : (
            <SidebarMenu className="gap-0">
              {items.map((item) => (
                <SidebarBoardRow
                  key={item.key}
                  item={item}
                  showLoops
                  tinted={tinted}
                  onOpen={onOpenBoard}
                >
                  {item.selected && orchestrator !== null ? (
                    <SidebarOrchestratorRow
                      entry={orchestrator}
                      active={orchestratorActive}
                      onOpen={onOpenOrchestrator}
                    />
                  ) : null}
                </SidebarBoardRow>
              ))}
              <SidebarMenuItem>
                <SidebarMenuButton
                  type="button"
                  className={BOARD_ROW_CLASS}
                  onClick={onCreate}
                >
                  <PlusIcon aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">Create board</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          )}
          {staleLabel === null ? null : (
            <p className="m-0 px-2 py-1 text-xs text-muted-foreground">
              {staleLabel}
            </p>
          )}
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  );
}
