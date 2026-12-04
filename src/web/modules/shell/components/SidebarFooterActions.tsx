import type { ReactNode } from "react";
import { PanelLeftOpen, Plus } from "lucide-react";
import type { Page } from "../../../../shared/route.js";
import { Button } from "@/components/ui/button";
import {
  SidebarFooter,
  SidebarMenu,
  useSidebar,
} from "@/components/ui/sidebar";
import { NavRow } from "@/modules/shell/components/NavRow";
import { SyncStatus } from "@/modules/shell/components/SyncStatus";
import type { SyncSnapshot } from "@/modules/shell/domain/sync-status";
import type { NavItem } from "../../../../shared/nav-items.js";

const FOOTER_BUTTON_CLASS = "text-muted-foreground hover:text-muted-foreground";

interface SidebarFooterActionsProps {
  current: Page;
  navItems: readonly NavItem[];
  sync: SyncSnapshot;
  accountSlot?: ReactNode;
  collapsed: boolean;
  canToggle: boolean;
  onNavigate: (page: Page) => void;
  onOpenCreateTicket: () => void;
}

export function SidebarFooterActions({
  current,
  navItems,
  sync,
  accountSlot,
  collapsed,
  canToggle,
  onNavigate,
  onOpenCreateTicket,
}: SidebarFooterActionsProps) {
  const { toggleSidebar } = useSidebar();
  return (
    <SidebarFooter className="gap-1 border-t border-border p-2">
      <div className="flex flex-col">
        <SyncStatus sync={sync} collapsed={collapsed} />
        {accountSlot}
      </div>
      <Button
        variant="secondary"
        size="sm"
        aria-label="New ticket"
        title="New ticket"
        className="w-full font-semibold hover:bg-(--surface-card-hover)"
        onClick={onOpenCreateTicket}
      >
        <Plus size={16} strokeWidth={2} aria-hidden="true" />
        {collapsed ? null : <span>New ticket</span>}
      </Button>
      <SidebarMenu className="gap-0">
        {navItems.map((item) => (
          <NavRow
            key={item.page}
            page={item.page}
            label={item.label}
            active={current === item.page}
            collapsed={collapsed}
            onNavigate={onNavigate}
          />
        ))}
        <NavRow
          page="settings"
          label="Settings"
          active={current === "settings"}
          collapsed={collapsed}
          onNavigate={onNavigate}
        />
      </SidebarMenu>
      {collapsed && canToggle ? (
        <div className="flex min-w-0 items-center justify-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className={FOOTER_BUTTON_CLASS}
            onClick={toggleSidebar}
          >
            <PanelLeftOpen size={16} />
          </Button>
        </div>
      ) : null}
    </SidebarFooter>
  );
}
