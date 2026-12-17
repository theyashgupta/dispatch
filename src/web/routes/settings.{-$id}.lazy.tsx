import { createLazyFileRoute } from "@tanstack/react-router";
import { AccountsHeaderView, AccountsView } from "@/modules/accounts";
import { CodexAccountView } from "@/modules/codex";
import { ConnectionsView } from "@/modules/connections";
import { ArchiveHeaderView, ArchiveView } from "@/modules/archive";
import { PlaybooksHeaderView, PlaybooksView } from "@/modules/playbooks";
import { SettingsView } from "@/modules/settings";
import { WorkspacesHeaderView, WorkspacesView } from "@/modules/workspaces";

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
      workspaces={{
        header: <WorkspacesHeaderView />,
        page: <WorkspacesView />,
      }}
      accounts={{
        header: <AccountsHeaderView />,
        page: (
          <>
            <AccountsView />
            <CodexAccountView />
          </>
        ),
      }}
    />
  );
}
