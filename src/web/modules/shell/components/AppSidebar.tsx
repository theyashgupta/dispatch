import type { ReactNode } from "react";
import type { Page } from "../../../../shared/route.js";
import { PanelLeftClose, Search } from "lucide-react";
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
import { SidebarFooterActions } from "@/modules/shell/components/SidebarFooterActions";
import {
  navGroups,
  type NavCounts,
  type NavItem,
} from "../../../../shared/nav-items.js";
import {
  boardsRailDot,
  boardsRailLabel,
} from "@/modules/shell/domain/rail-label";
import type { SyncSnapshot } from "@/modules/shell/domain/sync-status";

export interface AppSidebarProps {
  current: Page;
  navItems: readonly NavItem[];
  counts: NavCounts;
  sync: SyncSnapshot;
  accountSlot?: ReactNode;
  chatsSlot?: ReactNode;
  carousel: boolean;
  boards: SidebarBoardsData;
  onNavigate: (page: Page) => void;
  onSearchChats: () => void;
}

export function AppSidebar({
  current,
  navItems,
  counts,
  sync,
  accountSlot,
  chatsSlot,
  carousel,
  boards,
  onNavigate,
  onSearchChats,
}: AppSidebarProps) {
  const { state, isMobile, toggleSidebar } = useSidebar();
  const collapsed = state === "collapsed" && !isMobile;
  const canToggle = !isMobile && !carousel;
  const selectedItem = boards.items?.find((i) => i.selected);
  const selectedBoard = selectedItem
    ? { key: selectedItem.key, loops: selectedItem.loops }
    : null;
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

        <SidebarContent className="scroll-pb-4 gap-0 overflow-x-hidden p-2 pb-4 group-data-[collapsible=icon]:overflow-y-auto">
          <SidebarGroup className="p-0">
            <SidebarMenu className="gap-0">
              <NavRow
                page="chat"
                label="New chat"
                active={false}
                collapsed={collapsed}
                onNavigate={onNavigate}
              />
              {collapsed ? (
                <NavRow
                  page="chats"
                  label="Chats"
                  active={current === "chats"}
                  collapsed
                  onNavigate={onNavigate}
                />
              ) : (
                <NavRow
                  page="chats"
                  label="Search chats"
                  active={false}
                  collapsed={false}
                  icon={<Search size={16} />}
                  onNavigate={onSearchChats}
                />
              )}
            </SidebarMenu>
            {collapsed ? null : chatsSlot}
          </SidebarGroup>
          {navGroups(pageItems).map((entry) => (
            <SidebarGroup key={entry.group} className="p-0">
              {collapsed ? (
                <SidebarSeparator className="mx-1 my-2 bg-border data-[orientation=horizontal]:w-auto" />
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
                    spokenLabel={boardsRailLabel(selectedBoard)}
                    dot={boardsRailDot(selectedBoard?.loops ?? 0)}
                    onNavigate={onNavigate}
                  />
                </SidebarMenu>
              </SidebarGroup>
            </>
          ) : (
            <SidebarBoards {...boards} tinted={current === "board"} />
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
        />
      </nav>
    </Sidebar>
  );
}
