import type { ReactNode } from "react";
import { ArrowLeft, CircleX, ExternalLink, GitMerge } from "lucide-react";
import { DetailHeader, DetailScroll } from "@/components/DetailPaneBody";
import { LoadingButton } from "@/components/LoadingButton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { SidePanel } from "@/components/ui/side-panel";
import { REVIEW_CHAT_WIDTH_KEY } from "../domain/pr-review-layout";
import { PrDetailLoadError } from "./PrDetailLoadError";
import { PrDetailLoading } from "./PrDetailLoading";

interface PrDetailProps {
  title: string;
  headerLine: string;
  loading: boolean;
  loadError: string | null;
  retrying: boolean;
  gone?: "merged" | "closed" | null;
  merge?: ReactNode;
  strip?: ReactNode;
  chat?: {
    open: boolean;
    narrow: boolean;
    width?: number;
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
  gone = null,
  merge,
  strip,
  chat,
  children,
  onBack,
  onOpenOnGithub,
  onRetry,
}: PrDetailProps) {
  const openOnGithub = (
    <LoadingButton variant="secondary" size="sm" onClick={onOpenOnGithub}>
      <ExternalLink aria-hidden="true" />
      Open on GitHub
    </LoadingButton>
  );
  const back = onBack && (
    <Button
      variant="ghost"
      size="sm"
      aria-label="Back to pull requests"
      aria-keyshortcuts="Escape"
      onClick={onBack}
    >
      <ArrowLeft aria-hidden="true" />
      Pull requests
      <Kbd aria-hidden="true" className="hidden md:inline-flex">
        Esc
      </Kbd>
    </Button>
  );
  const backBar = back && (
    <div className="flex flex-none items-center overflow-x-auto border-b border-border bg-(--surface-column) px-4 py-2.5 md:px-6">
      {back}
    </div>
  );
  const goneAlert = gone && (
    <Alert role="status" data-testid="pr-gone">
      {gone === "merged" ? (
        <GitMerge aria-hidden="true" />
      ) : (
        <CircleX aria-hidden="true" />
      )}
      <AlertTitle>
        {gone === "merged" ? "Merged on GitHub" : "Closed on GitHub"}
      </AlertTitle>
      <AlertDescription>
        Nothing can be posted to this pull request.
      </AlertDescription>
    </Alert>
  );
  const detail = strip ? (
    <div
      className="flex h-full min-h-0 min-w-0 flex-col"
      data-testid="pr-detail"
    >
      {backBar}
      <div className="@container flex flex-none flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-(--surface-column) px-4 py-2.5 md:px-6">
        {strip}
        <span className="flex-1" />
        {merge}
        {openOnGithub}
      </div>
      <DetailScroll>
        {goneAlert}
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
    </div>
  ) : (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {backBar}
      <DetailScroll testId="pr-detail">
        <div className="@container flex flex-wrap items-start gap-3">
          <div className="flex min-w-0 grow basis-64 flex-col gap-1">
            <DetailHeader title={title}>
              <span className="font-mono text-xs wrap-anywhere">
                {headerLine}
              </span>
            </DetailHeader>
          </div>
          <div className="flex flex-wrap items-start gap-3">
            {merge}
            {openOnGithub}
          </div>
        </div>
        {goneAlert}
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
    </div>
  );

  if (!chat) return detail;

  return (
    <SidePanel
      placement="inline"
      title="Review chat"
      handleLabel="Resize chat"
      storageKey={REVIEW_CHAT_WIDTH_KEY}
      open={chat.open}
      expanded={chat.narrow}
      inlineWidth={chat.width}
      onClose={chat.onClose}
      main={<div className="flex h-full min-h-0 flex-col">{detail}</div>}
      panel={chat.panel}
    />
  );
}
