import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { DetailHeader, DetailScroll } from "@/components/DetailPaneBody";
import { LoadingButton } from "@/components/LoadingButton";
import { PrDetailLoadError } from "./PrDetailLoadError";
import { PrDetailLoading } from "./PrDetailLoading";

interface PrDetailProps {
  title: string;
  headerLine: string;
  loading: boolean;
  loadError: string | null;
  retrying: boolean;
  aside?: ReactNode;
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
  aside,
  children,
  onBack,
  onOpenOnGithub,
  onRetry,
}: PrDetailProps) {
  return (
    <DetailScroll testId="pr-detail">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <DetailHeader onBack={onBack} title={title}>
            <span className="font-mono text-xs wrap-anywhere">
              {headerLine}
            </span>
          </DetailHeader>
        </div>
        <LoadingButton variant="secondary" onClick={onOpenOnGithub}>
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
      {aside ? (
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
          <div className="flex min-w-0 flex-1 flex-col gap-4">{children}</div>
          <aside
            aria-label="Session"
            className="flex flex-col xl:w-82 xl:flex-none"
          >
            {aside}
          </aside>
        </div>
      ) : (
        children
      )}
    </DetailScroll>
  );
}
