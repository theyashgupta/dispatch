import { useState } from "react";
import type { PrRow } from "../../../../shared/pr-rows.js";
import {
  prReviewSessionId,
  prReviewTmuxName,
} from "../../../../shared/pr-review.js";
import { formatAge, nowMs } from "../../../../shared/format-age.js";
import { bindShortcuts } from "../../../../shared/shortcuts.js";
import { isWebUrl } from "../../../../shared/web-url.js";
import { useShortcuts } from "@/components/ui/hooks/use-shortcuts";
import { useSingleFlight } from "@/queries/single-flight";
import { PrDetail } from "@/modules/pull-requests/components/PrDetail";
import { PrReviewStart } from "@/modules/pull-requests/components/PrReviewStart";
import { PrStepIcon } from "@/modules/pull-requests/components/PrRow";
import {
  briefingContext,
  prHeaderLine,
} from "@/modules/pull-requests/domain/pr-detail-state";
import { PR_START_SHORTCUTS } from "@/modules/pull-requests/domain/pr-keys";
import {
  prFailureText,
  reviewFailureText,
} from "@/modules/pull-requests/domain/pr-error-copy";
import {
  DEFAULT_CAP_TEXT,
  isMine,
  lastRun,
  parseCapUsd,
  REVIEW_MODELS,
  reviewScreen,
  startHelperText,
} from "@/modules/pull-requests/domain/pr-review";
import {
  prReviewActions,
  usePrReviewQuery,
  usePrReviewSessionMutation,
  usePullRequestQuery,
  useReviewPlaybooksQuery,
} from "@/modules/pull-requests/queries/pull-requests-queries";
import { PrReviewContainer } from "./PrReviewContainer";

interface PrDetailContainerProps {
  row: PrRow;
  login: string | null;
  scopeId: string;
  onBack?: () => void;
  onNotice: (text: string) => void;
}

export function PrDetailContainer({
  row,
  login,
  scopeId,
  onBack,
  onNotice,
}: PrDetailContainerProps) {
  const [playbookChoice, setPlaybookChoice] = useState<string | null>(null);
  const [model, setModel] = useState<string>(REVIEW_MODELS[0].id);
  const [effort, setEffort] = useState("high");
  const [capText, setCapText] = useState(DEFAULT_CAP_TEXT);
  const [error, setError] = useState<string | null>(null);

  const {
    data: result,
    refetch,
    isFetching,
  } = usePullRequestQuery(row.owner, row.name, row.number);
  const detail = result?.ok ? result.detail : null;
  const id = prReviewSessionId(row.owner, row.name, row.number);
  const { data: session } = usePrReviewQuery(id);
  const mine = session?.isMine ?? isMine(row.author, login);
  const picker = useReviewPlaybooksQuery(mine ? "own" : "colleague");
  const start = usePrReviewSessionMutation();
  const submitStart = useSingleFlight(start.mutate);

  const header = {
    title: row.title,
    headerLine: prHeaderLine(row, detail),
    loading: result === undefined,
    loadError:
      result && !result.ok
        ? prFailureText(result.error, result.message, result.ssoUrl)
        : null,
    retrying: isFetching,
    onBack,
    onRetry: () => void refetch(),
    onOpenOnGithub: () => {
      if (isWebUrl(row.url)) window.open(row.url, "_blank", "noopener");
    },
  };

  const playbooks = picker.data?.valid ?? (picker.isError ? [] : null);
  const lastUsed = picker.data?.lastUsed;
  const playbook =
    playbookChoice ??
    (playbooks?.some((p) => p.name === lastUsed) ? lastUsed : undefined) ??
    playbooks?.[0]?.name ??
    "";
  const capUsd = parseCapUsd(capText);

  const run = lastRun(session);
  const reviewing =
    session !== undefined &&
    run !== undefined &&
    reviewScreen(session) !== "main";
  useShortcuts(bindShortcuts(PR_START_SHORTCUTS, { r: handleStart }), {
    menuOpen: false,
    scopeId,
    enabled: !reviewing,
  });

  function handleStart() {
    if (capUsd === null || playbook === "") return;
    setError(null);
    submitStart(
      prReviewActions.start({
        owner: row.owner,
        repo: row.name,
        number: row.number,
        playbook,
        model,
        effort,
        capUsd,
      }),
      {
        onSuccess: (outcome) => {
          if (!outcome.ok) setError(reviewFailureText(outcome));
        },
      },
    );
  }

  if (reviewing && session && run) {
    return (
      <PrReviewContainer
        key={run.id}
        session={session}
        run={run}
        header={header}
        onNotice={onNotice}
      />
    );
  }

  return (
    <PrDetail
      {...header}
      strip={
        <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
            <PrStepIcon step="not-reviewed" />
            Not reviewed
          </span>
          <span className="text-xs text-muted-foreground">
            {briefingContext(row, mine, formatAge(row.createdAt, nowMs()))}
          </span>
        </span>
      }
    >
      <PrReviewStart
        title={header.title}
        headerLine={header.headerLine}
        detail={detail}
        loading={header.loading}
        mine={mine}
        playbooks={playbooks}
        playbooksError={picker.isError}
        playbook={playbook}
        model={model}
        effort={effort}
        capText={capText}
        capValid={capUsd !== null}
        helper={startHelperText({
          mine,
          playbookSlug: playbooks?.find((p) => p.name === playbook)?.slug,
          tmuxName: prReviewTmuxName(row.owner, row.name, row.number),
          headSha: detail?.headSha ?? null,
        })}
        starting={start.isPending}
        error={error}
        onPlaybookChange={setPlaybookChoice}
        onModelChange={setModel}
        onEffortChange={setEffort}
        onCapTextChange={setCapText}
        onStart={handleStart}
      />
    </PrDetail>
  );
}
