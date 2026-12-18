import { useStaleVersion } from "@/queries/update-queries";
import { useStaleTab } from "@/modules/shell/hooks/use-stale-tab";
import { StaleTabBar } from "@/modules/shell/components/StaleTabBar";

export function StaleTabBarContainer() {
  const bar = useStaleTab(useStaleVersion());
  return bar ? <StaleTabBar {...bar} /> : null;
}
