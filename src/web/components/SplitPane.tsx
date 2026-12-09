import { useEffect, type ReactNode, type RefObject } from "react";
import {
  usePanelRef,
  type PanelImperativeHandle,
} from "react-resizable-panels";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { useLocalStorage } from "@/components/ui/hooks/use-local-storage";
import {
  SPLIT_WIDTH_MAX,
  SPLIT_WIDTH_MIN,
  clampSplitWidth,
} from "../../shared/split-width.js";

interface SplitPaneProps {
  list: ReactNode;
  detail: ReactNode;
  only?: "list" | "detail";
  rail?: ReactNode;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
}

const RAIL_PX = 64;

export const RESIZE_HANDLE_CLASS =
  "[transition:var(--hover-transition)] data-[separator=active]:bg-primary data-[separator=hover]:bg-(--hover-resize-handle)";

const PANE = "flex h-full min-h-0 min-w-0 flex-col";

function storeWidthNextFrame(
  panel: RefObject<PanelImperativeHandle | null>,
  store: (width: number) => void,
) {
  requestAnimationFrame(() => {
    if (panel.current) store(clampSplitWidth(panel.current.getSize().inPixels));
  });
}

export function SplitPane({
  list,
  detail,
  only,
  rail,
  collapsed = false,
  onCollapsedChange,
}: SplitPaneProps) {
  const [width, setWidth] = useLocalStorage("dsp.split.width", clampSplitWidth);
  const listPanel = usePanelRef();
  const canCollapse = rail !== undefined;
  const showRail = canCollapse && collapsed;

  useEffect(() => {
    const panel = listPanel.current;
    if (!panel) return;
    if (showRail && !panel.isCollapsed()) panel.collapse();
    if (!showRail && panel.isCollapsed()) panel.resize(width);
  }, [listPanel, showRail, width]);

  if (only !== undefined) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1">
        <div className={`${PANE} flex-1`}>
          {only === "list" ? list : detail}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <ResizablePanelGroup
        orientation="horizontal"
        onLayoutChanged={(_, meta) => {
          if (!meta.isUserInteraction) return;
          const panel = listPanel.current;
          if (canCollapse && panel && panel.isCollapsed() !== showRail) {
            onCollapsedChange?.(panel.isCollapsed());
          }
          if (!panel?.isCollapsed()) storeWidthNextFrame(listPanel, setWidth);
        }}
      >
        <ResizablePanel
          panelRef={listPanel}
          defaultSize={showRail ? RAIL_PX : width}
          minSize={SPLIT_WIDTH_MIN}
          collapsible={showRail}
          collapsedSize={RAIL_PX}
          maxSize={SPLIT_WIDTH_MAX}
          groupResizeBehavior="preserve-pixel-size"
        >
          <div className={PANE}>{showRail ? rail : list}</div>
        </ResizablePanel>
        <ResizableHandle className={RESIZE_HANDLE_CLASS} />
        <ResizablePanel minSize={240}>
          <div className={PANE}>{detail}</div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}
