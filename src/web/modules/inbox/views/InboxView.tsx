import { InboxContainer } from "@/modules/inbox/containers/InboxContainer";

const SCOPE_ID = "inbox-view";

export function InboxView() {
  return (
    <div id={SCOPE_ID} className="flex min-h-0 flex-auto flex-col">
      <InboxContainer scopeId={SCOPE_ID} />
    </div>
  );
}
