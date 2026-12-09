import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { DetailHeader, DetailScroll } from "@/components/DetailPaneBody";
import { LoadingButton } from "@/components/LoadingButton";
import { SidePanel } from "@/components/ui/side-panel";
import { PrDetailLoadError } from "./PrDetailLoadError";
import { PrDetailLoading } from "./PrDetailLoading";

interface PrDetailProps {
  title: string;
  headerLine: string;
  loading: boolean;
  loadError: string | null;
  retrying: boolean;
  terminal?: {
    open: boolean;
    narrow: boolean;
    onClose: () => void;
    panel: ReactNode;
  };
  children: ReactNode;
  onBack?: () => void;
  onOpenOnGithub: () => void;
  onRetry: () => void;
}

export function PrDetail({
  title,
  headerLine,
  loading,
  loadError,
  retrying,
  terminal,
  children,
  onBack,
  onOpenOnGithub,
  onRetry,
}: PrDetailProps) {
  const detail = (
    <DetailScroll testId="pr-detail">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <DetailHeader onBack={onBack} title={title}>
            <span className="font-mono text-xs wrap-anywhere">
              {headerLine}
            </span>
          </DetailHeader>
        </div>
        <LoadingButton variant="secondary" size="sm" onClick={onOpenOnGithub}>
          <ExternalLink aria-hidden="true" />
          Open on GitHub
        </LoadingButton>
      </div>
      {loading && <PrDetailLoading />}
      {loadError && (
        <PrDetailLoadError
          message={loadError}
          retrying={retrying}
          onRetry={onRetry}
          onOpenOnGithub={onOpenOnGithub}
        />
      )}
      {children}
    </DetailScroll>
  );

  if (!terminal) return detail;

  return (
    <SidePanel
      placement="inline"
      title="Review terminal"
      handleLabel="Resize terminal"
      storageKey="dsp.pr.terminal.width"
      open={terminal.open}
      expanded={terminal.narrow}
      onClose={terminal.onClose}
      main={<div className="flex h-full min-h-0 flex-col">{detail}</div>}
      panel={terminal.panel}
    />
  );
}
