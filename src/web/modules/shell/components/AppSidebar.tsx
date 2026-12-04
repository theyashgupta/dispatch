import type { ReactNode } from "react";
import type { Page } from "../../../../shared/route.js";
import { PanelLeftClose } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Glyph } from "@/components/icons/Glyph";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar";
import { Wordmark } from "@/components/Wordmark";
import { cn } from "@/lib/utils";
import { NavRow } from "@/modules/shell/components/NavRow";
import {
  SidebarBoards,
  type SidebarBoardsData,
} from "@/modules/shell/components/SidebarBoards";
import {
  SidebarDashboards,
  type SidebarDashboardsData,
} from "./SidebarDashboards";
import { SidebarFooterActions } from "@/modules/shell/components/SidebarFooterActions";
import {
  navGroups,
  type NavCounts,
  type NavItem,
} from "../../../../shared/nav-items.js";
import {
  boardsRailDot,
  boardsRailLabel,
  orchestratorRailLabel,
} from "@/modules/shell/domain/rail-label";
import type { SyncSnapshot } from "@/modules/shell/domain/sync-status";

export interface AppSidebarProps {
  current: Page;
  navItems: readonly NavItem[];
  counts: NavCounts;
  sync: SyncSnapshot;
  accountSlot?: ReactNode;
  carousel: boolean;
  boards: SidebarBoardsData;
  dashboards: SidebarDashboardsData;
  hasMainOrchestrator: boolean;
  onNavigate: (page: Page) => void;
  onOpenCreateTicket: () => void;
}

export function AppSidebar({
  current,
  navItems,
  counts,
  sync,
  accountSlot,
  carousel,
  boards,
  dashboards,
  hasMainOrchestrator,
  onNavigate,
  onOpenCreateTicket,
}: AppSidebarProps) {
  const { state, isMobile, toggleSidebar } = useSidebar();
  const collapsed = state === "collapsed" && !isMobile;
  const canToggle = !isMobile && !carousel;
  const selectedItem = boards.items?.find((i) => i.selected);
  const selectedBoard = selectedItem
    ? { key: selectedItem.key, loops: selectedItem.loops }
    : null;
  const needsYou = boards.orchestrator?.needsYou ?? 0;
  const pageItems = navItems.filter((item) => item.group !== "System");
  const footerItems = navItems.filter((item) => item.group === "System");
  const brand = (
    <>
      <Glyph size={16} title={collapsed ? "Dispatch" : undefined} />
      {collapsed ? null : <Wordmark />}
    </>
  );

  return (
    <Sidebar collapsible="icon" className="z-11">
      <nav
        aria-label="Primary"
        className="flex h-full min-h-0 flex-col select-none"
      >
        <SidebarHeader
          className={cn(
            "h-(--page-header-height) shrink-0 flex-row items-center gap-1 border-b border-border p-0 px-4 text-foreground",
            collapsed && "justify-center px-0",
          )}
        >
          {brand}
          {collapsed || !canToggle ? null : (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="ml-auto"
              onClick={toggleSidebar}
            >
              <PanelLeftClose size={16} />
            </Button>
          )}
        </SidebarHeader>

        <SidebarContent className="gap-0 overflow-x-hidden p-2 group-data-[collapsible=icon]:overflow-y-auto">
          {navGroups(pageItems).map((entry, index) => (
            <SidebarGroup key={entry.group} className="p-0">
              {collapsed ? (
                index > 0 ? (
                  <SidebarSeparator className="mx-1 my-2 bg-border data-[orientation=horizontal]:w-auto" />
                ) : null
              ) : entry.items.length > 1 ? (
                <SidebarGroupLabel className="h-auto rounded-none pt-2 pb-1 font-medium text-muted-foreground">
                  {entry.group}
                </SidebarGroupLabel>
              ) : null}
              <SidebarMenu className="gap-0">
                {entry.items.map((item) => (
                  <NavRow
                    key={item.page}
                    page={item.page}
                    label={item.label}
                    active={current === item.page}
                    collapsed={collapsed}
                    count={counts[item.page]}
                    neutral={item.page === "tickets"}
                    onNavigate={onNavigate}
                  />
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ))}
          {collapsed ? (
            <>
              <SidebarSeparator className="mx-1 my-2 bg-border data-[orientation=horizontal]:w-auto" />
              <SidebarGroup className="p-0">
                <SidebarMenu className="gap-0">
                  <NavRow
                    page="boards"
                    label="Boards"
                    active={current === "boards"}
                    collapsed
                    spokenLabel={boardsRailLabel(selectedBoard, needsYou)}
                    dot={boardsRailDot(selectedBoard?.loops ?? 0, needsYou)}
                    onNavigate={onNavigate}
                  />
                  {boards.orchestrator !== null ? (
                    <NavRow
                      page="orchestrator"
                      label={boards.orchestrator.label}
                      active={current === "orchestrator"}
                      collapsed
                      spokenLabel={orchestratorRailLabel(
                        boards.orchestrator.label,
                        boards.orchestrator.badge,
                      )}
                      dot={boards.orchestrator.badge === null ? null : "accent"}
                      onNavigate={onNavigate}
                    />
                  ) : null}
                  {hasMainOrchestrator ? (
                    <NavRow
                      page="dashboard"
                      label="Dashboards"
                      active={current === "dashboard"}
                      collapsed
                      onNavigate={onNavigate}
                    />
                  ) : null}
                </SidebarMenu>
              </SidebarGroup>
            </>
          ) : (
            <>
              <SidebarBoards {...boards} tinted={current === "board"} />
              <SidebarDashboards
                {...dashboards}
                tinted={current === "dashboard"}
              />
            </>
          )}
        </SidebarContent>

        <SidebarFooterActions
          current={current}
          navItems={footerItems}
          sync={sync}
          accountSlot={accountSlot}
          collapsed={collapsed}
          canToggle={canToggle}
          onNavigate={onNavigate}
          onOpenCreateTicket={onOpenCreateTicket}
        />
      </nav>
    </Sidebar>
  );
}
