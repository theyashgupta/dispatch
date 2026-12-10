import { useEffect, useState } from "react";
import type { PrRow } from "../../../../shared/pr-rows.js";
import { prReviewSessionId } from "../../../../shared/pr-review.js";
import { formatAge, nowMs } from "../../../../shared/format-age.js";
import { bindShortcuts } from "../../../../shared/shortcuts.js";
import { isWebUrl } from "../../../../shared/web-url.js";
import { useShortcuts } from "@/components/ui/hooks/use-shortcuts";
import { useSingleFlight } from "@/queries/single-flight";
import { PrDetail } from "@/modules/pull-requests/components/PrDetail";
import { PrMergeAction } from "@/modules/pull-requests/components/PrMergeAction";
import { PrReviewStart } from "@/modules/pull-requests/components/PrReviewStart";
import { PrStepIcon } from "@/modules/pull-requests/components/PrRow";
import {
  briefingContext,
  checksSummary,
  prGone,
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
  useMergePullRequestMutation,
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
  pinned: boolean;
  onBack?: () => void;
  onNotice: (text: string) => void;
  onGone: (isGone: boolean) => void;
}

export function PrDetailContainer({
  row,
  login,
  scopeId,
  pinned,
  onBack,
  onNotice,
  onGone,
}: PrDetailContainerProps) {
  const [playbookChoice, setPlaybookChoice] = useState<string | null>(null);
  const [model, setModel] = useState<string>(REVIEW_MODELS[0].id);
  const [effort, setEffort] = useState("high");
  const [capText, setCapText] = useState(DEFAULT_CAP_TEXT);
  const [error, setError] = useState<string | null>(null);
  const [mergeSha, setMergeSha] = useState<string | null>(null);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const merge = useMergePullRequestMutation();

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
  const submitMerge = useSingleFlight(merge.mutate);
  const gone = prGone(detail, session);
  const stoppedReason = session?.stoppedReason;

  useEffect(() => {
    if (detail) onGone(detail.state !== "open");
  }, [detail, onGone]);

  useEffect(() => {
    if (pinned || stoppedReason === "merged" || stoppedReason === "closed") {
      void refetch();
    }
  }, [pinned, stoppedReason, refetch]);

  function handleMerge() {
    if (mergeSha === null || merge.isPending) return;
    setMergeError(null);
    submitMerge(
      {
        owner: row.owner,
        repo: row.name,
        number: row.number,
        sha: mergeSha,
      },
      {
        onSuccess: (outcome) => {
          if (outcome.ok) {
            setMergeSha(null);
            onNotice(`Merged ${row.repo}#${row.number} on GitHub.`);
          } else setMergeError(reviewFailureText(outcome));
        },
      },
    );
  }

  const mergeAction =
    detail?.merge && gone === null ? (
      <PrMergeAction
        info={detail.merge}
        title={detail.title}
        number={row.number}
        base={detail.base}
        head={detail.head}
        headSha={mergeSha ?? detail.headSha}
        checksText={checksSummary(detail.checks).text}
        failing={detail.checks.filter((c) => c.state === "fail").length}
        open={mergeSha !== null}
        merging={merge.isPending}
        error={mergeError}
        onOpen={() => {
          setMergeError(null);
          setMergeSha(detail.headSha);
        }}
        onClose={() => setMergeSha(null)}
        onMerge={handleMerge}
      />
    ) : undefined;

  const header = {
    title: detail?.title ?? row.title,
    headerLine: prHeaderLine(row, detail),
    loading: result === undefined,
    loadError:
      result && !result.ok
        ? prFailureText(result.error, result.message, result.ssoUrl)
        : null,
    retrying: isFetching,
    gone,
    merge: mergeAction,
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
    enabled: !reviewing && gone === null,
  });

  function handleStart() {
    if (capUsd === null || playbook === "" || gone !== null) return;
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
        locked={gone !== null}
        helper={startHelperText({
          mine,
          playbookSlug: playbooks?.find((p) => p.name === playbook)?.slug,
          headSha: detail?.headSha ?? null,
          closed: gone !== null,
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
