import { useId } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Label } from "@/components/ui/label";
import { idleReason } from "@/modules/settings/domain/update-mode";
import type { UpdateMode, UpdateStatus } from "../../../../shared/types.js";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { Caption } from "@/modules/settings/components/Caption";
import { LoadingButton } from "@/components/LoadingButton";
import type { RunPhase } from "@/modules/settings/domain/update-run";

interface UpdatesSectionProps {
  settings?: {
    updateMode: UpdateMode;
    hasService: boolean;
    installMode: UpdateStatus["installMode"];
  };
  settingsError: boolean;
  saving: boolean;
  saveError: boolean;
  onModeChange: (value: UpdateMode) => void;
  status: UpdateStatus | undefined;
  loadError: boolean;
  phase: RunPhase;
  onRunUpdate: () => void;
}

export function UpdatesSection(props: UpdatesSectionProps) {
  const fieldId = useId();
  const { settings, settingsError, saving, saveError, onModeChange } = props;
  const reason = settings
    ? idleReason(settings.installMode, settings.hasService)
    : null;
  const mode = settings?.updateMode ?? "tell";
  return (
    <>
      <Field className="gap-1">
        <Label htmlFor={fieldId}>Updates</Label>
        <Select
          value={mode}
          disabled={!settings || settingsError || saving}
          onValueChange={(value) => {
            if (value === "tell" || value === "idle" || value === "off")
              onModeChange(value);
          }}
        >
          <SelectTrigger id={fieldId} className="w-full">
            <SelectValue>
              {mode === "tell"
                ? "Tell me"
                : mode === "idle"
                  ? "Install when idle"
                  : "Off"}
            </SelectValue>
            {((!settings && !settingsError) || saving) && <Spinner />}
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="tell">Tell me</SelectItem>
            <SelectItem value="idle" disabled={!!reason}>
              Install when idle
            </SelectItem>
            <SelectItem value="off">Off</SelectItem>
          </SelectContent>
        </Select>
        {settingsError ? (
          <span role="alert">
            Couldn't load the update setting. Reopen settings to retry.
          </span>
        ) : (
          reason && (
            <span className="text-sm text-muted-foreground">{reason}</span>
          )
        )}
        {saveError && (
          <span role="alert" className="text-destructive-text">
            Couldn't save the update setting. Try again.
          </span>
        )}
      </Field>
      <UpdateVersions {...props} />
    </>
  );
}

function UpdateVersions({
  status,
  loadError,
  phase,
  onRunUpdate,
}: UpdatesSectionProps) {
  if (loadError) {
    return (
      <span className="text-base text-muted-foreground">
        Couldn't check for updates. Reopen settings to retry.
      </span>
    );
  }
  if (!status) return null;

  const canUpdate = status.installMode === "global" && status.updateAvailable;
  const pending = phase.kind === "pending";

  return (
    <>
      <Field className="gap-1">
        <Caption>Current version</Caption>
        <span className="text-base text-foreground">{`v${status.current}`}</span>
      </Field>
      <Field className="gap-1">
        <Caption>Latest version</Caption>
        <span className="text-base text-foreground">
          {status.latest ? `v${status.latest}` : "Unknown"}
        </span>
      </Field>
      {canUpdate ? (
        <div>
          <LoadingButton
            variant="primary"
            disabled={pending || phase.kind === "success"}
            loading={pending}
            onClick={onRunUpdate}
          >
            Run update
          </LoadingButton>
        </div>
      ) : (
        status.installMode !== "global" && (
          <span className="text-base text-muted-foreground">
            {`Installed with ${status.installMode}. Update it with your package manager.`}
          </span>
        )
      )}
      {phase.kind === "success" && (
        <span role="status" className="text-base text-foreground">
          {`Updated to v${phase.version}. Restart dispatch to use it`}
        </span>
      )}
      {phase.kind === "error" && (
        <Alert variant="destructive" className="flex flex-col gap-1">
          <AlertDescription className="font-semibold">
            Couldn't update automatically. Run it yourself:
          </AlertDescription>
          <code className="line-clamp-3 font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap text-muted-foreground">
            {phase.command}
          </code>
        </Alert>
      )}
    </>
  );
}
