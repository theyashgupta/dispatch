import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Page, Route } from "../../../../shared/route.js";
import { useSidebar } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { AppSidebar } from "@/modules/shell/components/AppSidebar";
import { BottomBar } from "@/modules/shell/components/BottomBar";
import { PageHeader } from "@/modules/shell/components/PageHeader";
import { TopBar } from "@/modules/shell/components/TopBar";
import type { SidebarBoardsData } from "./SidebarBoards";
import type { NavCounts, NavItem } from "../../../../shared/nav-items.js";
import { routeHasBottomBar } from "@/modules/shell/domain/bottom-bar";
import type { SyncSnapshot } from "@/modules/shell/domain/sync-status";
import { useBarVisible } from "@/modules/shell/hooks/use-bar-visible";
import { usePublishedHeight } from "@/modules/shell/hooks/use-published-height";
import { useMenuFocusReturn } from "@/modules/shell/hooks/use-menu-focus-return";

interface ShellFrameProps {
  route: Route;
  onNavigate: (page: Page) => void;
  navItems: readonly NavItem[];
  counts: NavCounts;
  sync: SyncSnapshot;
  accountSlot?: ReactNode;
  chatsSlot?: ReactNode;
  onSearchChats: () => void;
  carousel: boolean;
  boards: SidebarBoardsData;
  pageTitle: string;
  pageCount?: number;
  headerView?: ReactNode;
  banner: ReactNode;
  content: ReactNode;
  detail: ReactNode;
  children?: ReactNode;
  onMobileOpenChange?: (open: boolean) => void;
}

export function ShellFrame({
  route,
  onNavigate,
  navItems,
  counts,
  sync,
  accountSlot,
  chatsSlot,
  onSearchChats,
  carousel,
  boards,
  pageTitle,
  pageCount,
  headerView,
  banner,
  content,
  detail,
  children,
  onMobileOpenChange,
}: ShellFrameProps) {
  const { isMobile, openMobile, setOpenMobile, state } = useSidebar();
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [chrome, setChrome] = useState<HTMLDivElement | null>(null);
  usePublishedHeight(chrome, root, "--chrome-top");
  const [column, setColumn] = useState<HTMLDivElement | null>(null);
  const routeBar = routeHasBottomBar(route);
  const barVisible = useBarVisible(
    isMobile && routeBar ? column : null,
    route.page,
  );
  const barHidden = !routeBar || !barVisible;
  const phoneSheetOpen = isMobile && openMobile;
  const afterSheetClose = useRef<(() => void) | null>(null);
  useMenuFocusReturn(phoneSheetOpen, afterSheetClose);

  useEffect(() => {
    if (!isMobile) setOpenMobile(false);
  }, [isMobile, setOpenMobile]);
  useEffect(() => {
    onMobileOpenChange?.(phoneSheetOpen);
  }, [phoneSheetOpen, onMobileOpenChange]);

  return (
    <div
      ref={setRoot}
      className={cn(
        "contents",
        isMobile
          ? "[--nav-current:0px]"
          : state === "collapsed"
            ? "[--nav-current:var(--nav-width-collapsed)]"
            : "[--nav-current:var(--nav-width)]",
      )}
    >
      <AppSidebar
        current={route.page}
        navItems={navItems}
        counts={counts}
        sync={sync}
        accountSlot={accountSlot}
        chatsSlot={chatsSlot}
        onSearchChats={() => {
          if (!phoneSheetOpen) return onSearchChats();
          afterSheetClose.current = onSearchChats;
          setOpenMobile(false);
        }}
        carousel={carousel}
        boards={{
          ...boards,
          onOpenBoard: (key) => {
            boards.onOpenBoard(key);
            setOpenMobile(false);
          },
          onCreate: () => {
            boards.onCreate();
            setOpenMobile(false);
          },
        }}
        onNavigate={(page) => {
          onNavigate(page);
          setOpenMobile(false);
        }}
      />
      <div
        ref={setColumn}
        className="flex min-w-0 flex-1 flex-col overflow-hidden"
        inert={phoneSheetOpen}
      >
        <div ref={setChrome} className="shrink-0">
          {isMobile ? <TopBar title={pageTitle} count={pageCount} /> : null}
          {banner}
          <PageHeader
            title={pageTitle}
            count={pageCount}
            titleHidden={isMobile}
          >
            {headerView}
          </PageHeader>
        </div>
        {content}
        {isMobile ? (
          <BottomBar
            current={route.page}
            onNavigate={onNavigate}
            hidden={barHidden}
          />
        ) : null}
      </div>
      <div className="contents" inert={phoneSheetOpen}>
        {detail}
      </div>
      {children}
    </div>
  );
}
