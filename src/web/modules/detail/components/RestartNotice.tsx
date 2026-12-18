import { PanelMutedNotice } from "@/components/chat/PanelNotice";
import { LoadingButton } from "@/components/LoadingButton";

interface RestartNoticeProps {
  feature: string;
  agentLabel: string;
  pending: boolean;
  error: string | null;
  onRestart: () => void;
}

export function RestartNotice({
  feature,
  agentLabel,
  pending,
  error,
  onRestart,
}: RestartNoticeProps) {
  return (
    <PanelMutedNotice
      label="This chat started before the update."
      action={
        <LoadingButton
          className="w-full sm:w-fit"
          loading={pending}
          onClick={onRestart}
        >
          Restart {agentLabel}
        </LoadingButton>
      }
    >
      Restart the session to get {feature}.
      {error && (
        <span role="alert" className="block text-destructive-text">
          {error === "turn-running"
            ? "Wait for the turn to end, then restart."
            : `Couldn't restart ${agentLabel}. Check the session and try again.`}
        </span>
      )}
    </PanelMutedNotice>
  );
}
