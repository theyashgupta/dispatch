import type { ReactNode } from "react";
import type { Page } from "../../../../shared/route.js";
import { Badge } from "@/components/ui/badge";
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { NavIcon } from "@/modules/shell/components/NavIcon";
import { navRailDot, navRailLabel } from "@/modules/shell/domain/rail-label";

const ROW_CLASS =
  "font-medium text-base text-muted-foreground hover:text-muted-foreground group-data-[collapsible=icon]:w-full! group-data-[collapsible=icon]:justify-center data-[active=true]:hover:text-(--accent-text)";

const DOT_TONE = {
  accent: "bg-(--accent)",
  live: "bg-(--col-in-progress)",
  muted: "bg-muted-foreground",
} as const;

interface NavRowProps {
  page: Page;
  label: string;
  active: boolean;
  collapsed: boolean;
  count?: number;
  neutral?: boolean;
  spokenLabel?: string;
  dot?: "accent" | "live" | "muted" | null;
  icon?: ReactNode;
  onNavigate: (page: Page) => void;
}

export function NavRow({
  page,
  label,
  active,
  collapsed,
  count = 0,
  neutral = false,
  spokenLabel,
  dot,
  icon = <NavIcon page={page} />,
  onNavigate,
}: NavRowProps) {
  const tone = dot === undefined ? navRailDot(count, neutral) : dot;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        type="button"
        isActive={active}
        aria-current={active ? "page" : undefined}
        aria-label={
          collapsed ? (spokenLabel ?? navRailLabel(label, count)) : undefined
        }
        tooltip={collapsed ? label : undefined}
        className={ROW_CLASS}
        onClick={() => onNavigate(page)}
      >
        {collapsed && tone !== null ? (
          <span className="relative inline-flex">
            {icon}
            <span
              aria-hidden="true"
              className={`absolute -top-0.5 -right-0.5 size-1.5 rounded-full ${DOT_TONE[tone]}`}
            />
          </span>
        ) : (
          icon
        )}
        {collapsed ? null : (
          <span className="min-w-0 flex-1 truncate" title={label}>
            {label}
          </span>
        )}
        {collapsed || count <= 0 ? null : (
          <Badge tone={neutral ? "neutral" : "accent"}>{count}</Badge>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
