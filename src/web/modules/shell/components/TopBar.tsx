import { Menu } from "lucide-react";
import { PageHeaderCount } from "@/components/PageHeaderCount";
import { Button } from "@/components/ui/button";
import { Glyph } from "@/components/icons/Glyph";
import { useSidebar } from "@/components/ui/sidebar";
import { SHELL_IDS } from "@/modules/shell/domain/shell-ids";

interface TopBarProps {
  title: string;
  count?: number;
}

export function TopBar({ title, count }: TopBarProps) {
  const { openMobile, setOpenMobile } = useSidebar();
  return (
    <div className="flex h-(--page-header-height) shrink-0 items-center gap-2 border-b border-border bg-(--surface-column) px-4 select-none">
      <Glyph size={16} title="Dispatch" />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
        {title}
      </span>
      {count != null && <PageHeaderCount count={count} />}
      <Button
        id={SHELL_IDS.navMenu}
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground"
        aria-label="Open navigation"
        aria-expanded={openMobile}
        onClick={() => setOpenMobile(true)}
      >
        <Menu size={16} strokeWidth={2} aria-hidden="true" />
      </Button>
    </div>
  );
}
