import { useEffect, useRef, useState } from "react";
import { Copy, X } from "lucide-react";
import type {
  UpdateMode,
  UpdateRunResult,
  UpdateStatus,
} from "../../../../shared/types.js";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

const NPX_COMMAND = "npx @theyashgupta/dispatch@latest";

interface UpdateBannerProps {
  mode?: UpdateMode;
  status: UpdateStatus | null;
  dismissedVersion: string | null;
  onDismiss: (version: string) => void;
  onRunUpdate: () => void;
  pending: boolean;
  result: UpdateRunResult | undefined;
  failed: boolean;
}

const rowClass =
  "min-h-(--page-header-height) flex-wrap gap-2 flex-none items-center justify-between rounded-none border-0 border-b border-border bg-(--surface-column) px-3 py-1 text-sm font-semibold select-none flex";

function Dot({ className }: { className: string }) {
  return (
    <span
      aria-hidden
      className={`size-2 flex-none rounded-full ${className}`}
    />
  );
}

export function UpdateBanner({
  mode = "tell",
  status,
  dismissedVersion,
  onDismiss,
  onRunUpdate,
  pending,
  result,
  failed,
}: UpdateBannerProps) {
  const [copied, setCopied] = useState(false);
  const runButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);

  const settled = !pending && result !== undefined;
  const version = settled && result.ok ? result.version : null;
  const errored = !pending && (failed || (settled && !result.ok));

  useEffect(() => {
    if (!errored) return;
    const id = requestAnimationFrame(() => runButtonRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [errored]);

  function handleCopy(command: string) {
    void navigator.clipboard.writeText(command).then(() => setCopied(true));
  }

  if (mode === "off") return null;
  if (version) {
    return (
      <Alert role="status" aria-live="polite" className={rowClass}>
        <div className="flex items-center gap-1 text-(--status-ok)">
          <Dot className="bg-(--status-ok)" />
          {`Updated to v${version}. Restart dispatch to use it`}
        </div>
      </Alert>
    );
  }

  if (!status || !status.updateAvailable || status.latest == null) {
    return null;
  }
  if (!pending && status.latest === dismissedVersion) {
    return null;
  }

  const outcome = status.lastAuto;
  const autoError =
    !pending &&
    status.installMode === "global" &&
    outcome?.ok === false &&
    (outcome.to === status.latest || outcome.requested === status.latest)
      ? outcome
      : null;
  const failure =
    autoError ?? (errored ? { to: status.latest, from: status.current } : null);
  const waiting =
    mode === "idle" && status.installMode === "global" && !pending && !failure;
  const suffix =
    status.installMode === "npx"
      ? ". Run:"
      : status.installMode === "local"
        ? ". This is a dev checkout. Pull the latest changes to update."
        : "";

  return (
    <div className="flex min-w-0 flex-col">
      <Alert role="status" aria-live="polite" className={rowClass}>
        <div className="flex min-w-16 flex-1 items-center gap-1 text-foreground">
          <Dot className="bg-(--status-stale)" />
          {pending ? (
            <span>Running update…</span>
          ) : status.summary ? (
            <span className="truncate" title={status.summary}>
              v{status.latest}
              <span className="hidden xs:inline">: {status.summary}</span>
            </span>
          ) : (
            <span>
              <span className="hidden xs:inline">Update available: </span>v
              {status.latest}
              {suffix}
            </span>
          )}
        </div>
        {status.summary && suffix && !pending && <span>{suffix.slice(2)}</span>}
        {status.installMode === "npx" && (
          <>
            <span className="font-mono font-semibold text-muted-foreground">
              {NPX_COMMAND}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              aria-label={copied ? "Copied" : "Copy update command"}
              onClick={() => handleCopy(NPX_COMMAND)}
            >
              <Copy />
            </Button>
          </>
        )}
        {waiting && (
          <span className="order-last w-full md:order-none md:w-auto">
            Waiting for idle sessions
          </span>
        )}
        {status.notesUrl && (
          <a
            className="inline-flex min-h-6 shrink-0 items-center text-sm underline"
            href={status.notesUrl}
            target="_blank"
            rel="noreferrer"
          >
            Release notes
          </a>
        )}
        <div className="flex shrink-0 items-center gap-2">
          {status.installMode === "global" && (
            <Button
              variant="primary"
              ref={runButtonRef}
              size="md"
              className="font-semibold"
              disabled={pending}
              aria-busy={pending}
              onClick={onRunUpdate}
            >
              {pending && <Spinner aria-hidden="true" />}
              Run update
            </Button>
          )}
          {!pending && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              aria-label="Dismiss update notice"
              onClick={() => {
                if (status.latest) onDismiss(status.latest);
              }}
            >
              <X
                className={
                  failure
                    ? "size-4 max-xs:size-6 max-xs:text-foreground"
                    : "size-4"
                }
              />
            </Button>
          )}
        </div>
      </Alert>
      {failure && (
        <Alert
          variant="destructive"
          className="grid-cols-1 gap-2 rounded-none border-0 border-b border-border bg-(--surface-column) px-4 py-2"
        >
          <AlertTitle className="col-start-1 line-clamp-none text-sm font-semibold">
            {`Couldn't install v${failure.to}. Dispatch stays on v${failure.from}. Select Run update to try again.`}
          </AlertTitle>
        </Alert>
      )}
    </div>
  );
}
