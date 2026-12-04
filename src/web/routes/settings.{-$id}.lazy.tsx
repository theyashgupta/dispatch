import { createLazyFileRoute } from "@tanstack/react-router";
import { ConnectionsView } from "@/modules/connections";
import { ArchiveHeaderView, ArchiveView } from "@/modules/archive";
import { PlaybooksHeaderView, PlaybooksView } from "@/modules/playbooks";
import { SettingsView } from "@/modules/settings";

export const Route = createLazyFileRoute("/settings/{-$id}")({
  component: SettingsRoute,
});

function SettingsRoute() {
  const { id } = Route.useParams();
  return (
    <SettingsView
      tabId={id}
      connections={<ConnectionsView />}
      playbooks={{ header: <PlaybooksHeaderView />, page: <PlaybooksView /> }}
      archive={{ header: <ArchiveHeaderView />, page: <ArchiveView /> }}
    />
  );
}
