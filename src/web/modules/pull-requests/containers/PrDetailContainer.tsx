import { type ReactNode, useEffect, useState } from "react";
import { parseBoardKey } from "../../../../shared/board-key.js";
import type { BoardKey } from "../../../../shared/types.js";
import type { PrRow } from "../../../../shared/pr-rows.js";
import {
  lastFullRun,
  prReviewSessionId,
  type ReviewExtraRepo,
  type ReviewRunKind,
} from "../../../../shared/pr-review.js";
import { formatAge, nowMs } from "../../../../shared/format-age.js";
import { bindShortcuts } from "../../../../shared/shortcuts.js";
import { isWebUrl } from "../../../../shared/web-url.js";
import { useShortcuts } from "@/components/ui/hooks/use-shortcuts";
import { useSingleFlight } from "@/queries/single-flight";
import { prLookupFailure } from "@/modules/pull-requests/domain/pr-lookup";
import { PrDetail } from "@/modules/pull-requests/components/PrDetail";
import { PrMergeAction } from "@/modules/pull-requests/components/PrMergeAction";
import { PrReviewModelFields } from "@/modules/pull-requests/components/PrReviewModelFields";
import { PrReviewStart } from "@/modules/pull-requests/components/PrReviewStart";
import { PrStepIcon } from "@/modules/pull-requests/components/PrRow";
import {
  briefingContext,
  checksSummary,
  prGone,
  prHeaderLine,
} from "@/modules/pull-requests/domain/pr-detail-state";
import { PR_START_SHORTCUTS } from "@/modules/pull-requests/domain/pr-keys";
import { reviewFailureText } from "@/modules/pull-requests/domain/pr-error-copy";
import {
  DEFAULT_CAP_TEXT,
  reviewDefaults,
  reviewLookupReady,
  reviewRefusalTarget,
  restartExtras,
  formatUsd,
  isMine,
  lastRun,
  parseCapUsd,
  playbookRefusal,
  REVIEW_MODELS,
  reviewScreen,
  reviewStartAccount,
  showReReviewStart,
  startHelperText,
  startRefusal,
} from "@/modules/pull-requests/domain/pr-review";
import {
  prReviewActions,
  useMergePullRequestMutation,
  usePrReviewQuery,
  usePrReviewSessionMutation,
  usePullRequestQuery,
  useReviewClonesQuery,
  useReviewPlaybooksQuery,
} from "@/modules/pull-requests/queries/pull-requests-queries";
import { PrReviewContainer, type ReviewChatLayout } from "./PrReviewContainer";

interface ReviewStartPicked {
  clonePath: string;
  extraRepos: ReviewExtraRepo[];
  accountId?: string;
}

export type StartDialogSlot = (props: {
  title: string;
  repository: string;
  base: string;
  clones: string[] | null;
  contextBoard?: BoardKey;
  kept: string | null;
  pending: boolean;
  error: string | null;
  refusal: string | null;
  reviewAccount: string | undefined;
  limitedAccountId?: string;
  fields?: ReactNode;
  extraRepos?: ReviewExtraRepo[];
  onFolderChange: () => Promise<unknown>;
  onStart: (picked: ReviewStartPicked, isOpen: () => boolean) => void;
  onClose: () => void;
}) => ReactNode;

interface PrDetailContainerProps {
  chatLayout: ReviewChatLayout;
  row: PrRow;
  login: string | null;
  scopeId: string;
  requested: { mode: ReviewRunKind } | null;
  onHandled: () => void;

  pinned: boolean;
  onBack: () => void;
  onNotice: (text: string) => void;
  onGone: (isGone: boolean) => void;
  renderStartDialog: StartDialogSlot;
}

export function PrDetailContainer({
  chatLayout,
  row,
  login,
  scopeId,
  requested,
  onHandled,
  pinned,
  onBack,
  onNotice,
  onGone,
  renderStartDialog,
}: PrDetailContainerProps) {
  const [pickRun, setPickRun] = useState<string | null>(null);
  const [pendingMode, rerun] = useState<ReviewRunKind | null>(
    requested?.mode ?? null,
  );
  const [lastRequest, setLastRequest] = useState(requested);
  const [playbookChoice, setPlaybookChoice] = useState<string | null>(null);
  const [model, setModel] = useState<string>(REVIEW_MODELS[0].id);
  const [effort, setEffort] = useState("high");
  const [capText, setCapText] = useState(DEFAULT_CAP_TEXT);
  const [error, setError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [mergeSha, setMergeSha] = useState<string | null>(null);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const merge = useMergePullRequestMutation();

  const {
    data: result,
    refetch,
    isFetching,
    isError: detailFailed,
  } = usePullRequestQuery(row.owner, row.name, row.number);
  const detail = result?.ok ? result.detail : null;
  const id = prReviewSessionId(row.owner, row.name, row.number);
  const { data: session, isError: sessionFailed } = usePrReviewQuery(id);
  const mine = session?.isMine ?? isMine(detail?.author ?? row.author, login);
  const picker = useReviewPlaybooksQuery(mine ? "own" : "colleague");
  const start = usePrReviewSessionMutation();
  const submitStart = useSingleFlight(start.mutate);
  const submitMerge = useSingleFlight(merge.mutate);
  const gone = prGone(detail, session);
  const run = lastRun(session);
  const [mode, setMode] = useState<"review" | "re-review">("review");
  const reviewing =
    pickRun !== run?.id &&
    session !== undefined &&
    run !== undefined &&
    reviewScreen(session) !== "main";
  const clones = useReviewClonesQuery(row.owner, row.name, dialogOpen);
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
    loadError: result && !result.ok ? prLookupFailure(result, login) : null,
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

  useShortcuts(bindShortcuts(PR_START_SHORTCUTS, { r: () => handleStart() }), {
    menuOpen: false,
    scopeId,
    enabled: !reviewing && gone === null && !dialogOpen,
  });

  function handleStart(recheck = false) {
    if (
      capUsd === null ||
      (!recheck && playbook === "") ||
      gone !== null ||
      !detail
    )
      return;
    setMode(recheck ? "re-review" : "review");
    setError(null);
    setDialogOpen(true);
  }

  const defaults = session
    ? reviewDefaults(session, pendingMode ?? mode)
    : null;

  function fullStart() {
    if (!run || !defaults) return;
    setDialogOpen(false);
    setPlaybookChoice(
      playbooks?.some((p) => p.name === defaults.playbook)
        ? defaults.playbook
        : null,
    );
    setCapText(formatUsd(defaults.capUsd));
    setModel(defaults.model);
    setEffort(defaults.effort);
    setPickRun(run.id);
  }

  if (requested !== lastRequest) {
    setLastRequest(requested);
    if (requested) rerun(requested.mode);
  }
  const lookupReady = reviewLookupReady({
    hasDetail: detail !== null,
    fetching: isFetching,
    settled: result !== undefined || detailFailed,
  });
  useEffect(() => {
    if (requested) onHandled();
  }, [requested, onHandled]);

  const ready =
    lookupReady &&
    (session !== undefined || sessionFailed) &&
    (pendingMode === "re-review" || playbooks !== null);
  if (pendingMode && ready) {
    rerun(null);
    if (defaults && detail && gone === null) {
      setError(null);
      if (
        pendingMode === "review" &&
        (!session ||
          !lastFullRun(session)?.playbook ||
          playbookRefusal(
            pendingMode,
            defaults.playbook,
            playbooks,
            picker.isError,
          ))
      ) {
        fullStart();
      } else {
        setPickRun(null);
        setModel(defaults.model);
        setEffort(defaults.effort);
        setMode(pendingMode);
        setDialogOpen(true);
      }
    }
  }

  function startPicked(picked: ReviewStartPicked, isOpen: () => boolean) {
    setRefusal(null);
    const settings =
      reviewing && defaults
        ? { ...defaults, model, effort }
        : capUsd === null
          ? null
          : { playbook, model, effort, capUsd };
    if (gone !== null || settings === null || start.isPending) return;
    const refused = startRefusal(run);
    if (refused !== null) {
      setError(refused);
      return;
    }
    setError(null);
    const problem = playbookRefusal(
      mode,
      settings.playbook,
      playbooks,
      picker.isError,
    );
    if (problem) {
      if (reviewing) fullStart();
      else setError(reviewFailureText({ error: problem }));
      return;
    }
    const action = prReviewActions.pickedStart(
      session,
      {
        owner: row.owner,
        repo: row.name,
        number: row.number,
        ...settings,
        ...(mode === "re-review" && { mode }),
        clonePath: picked.clonePath,
        ...(picked.extraRepos.length === 0
          ? {}
          : { extraRepos: picked.extraRepos }),
        ...(picked.accountId !== undefined && {
          accountId: picked.accountId,
        }),
      },
      reviewing,
    );
    submitStart(action, {
      onSuccess: (outcome) => {
        if (outcome.ok) {
          setPickRun(null);
          setDialogOpen(false);
          return;
        }
        const target = reviewRefusalTarget(outcome.error, reviewing, isOpen);
        if (target === "start") {
          fullStart();
          return;
        }
        if (target === "notice") {
          if (isOpen()) setDialogOpen(false);
          onNotice(reviewFailureText(outcome));
          return;
        }
        setError(reviewFailureText(outcome));
        setRefusal(outcome.error);
      },
    });
  }

  const dialog =
    dialogOpen && detail && gone === null
      ? renderStartDialog({
          title: `${row.repo}#${row.number}${reviewing && mode === "re-review" ? " · Re-review" : ""}`,
          repository: `${row.owner}/${row.name}`,
          base: detail.base,
          clones:
            clones.data === undefined || clones.isFetching || clones.isError
              ? null
              : clones.data.clones.map((c) => c.path),
          contextBoard: session
            ? (parseBoardKey(
                clones.data?.clones.find(
                  (clone) => clone.path === session.repoPath,
                )?.boardKey ?? "",
              ) ?? undefined)
            : undefined,
          kept: session?.repoPath ?? clones.data?.selected ?? null,
          pending: start.isPending,
          error:
            error ??
            (clones.isError
              ? `Couldn't read the local clones of ${row.owner}/${row.name}.`
              : null),
          refusal: error === null ? null : refusal,
          reviewAccount: reviewStartAccount(session),
          limitedAccountId: run?.limitedAccountId,
          extraRepos: session ? restartExtras(session).extraRepos : undefined,
          fields: reviewing ? (
            <PrReviewModelFields
              model={model}
              effort={effort}
              onModelChange={setModel}
              onEffortChange={setEffort}
            />
          ) : undefined,
          onFolderChange: () => clones.refetch(),
          onStart: startPicked,
          onClose: () => {
            setDialogOpen(false);
            setError(null);
          },
        })
      : null;

  if (reviewing && session && run) {
    return (
      <>
        <PrReviewContainer
          chatLayout={chatLayout}
          key={run.id}
          session={session}
          run={run}
          header={header}
          onNotice={onNotice}
          rerun={rerun}
          runningAgain={start.isPending}
          onChangeRepos={() => rerun(run.kind ?? "review")}
        />
        {dialog}
      </>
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
        error={dialogOpen ? null : error}
        onPlaybookChange={setPlaybookChoice}
        onModelChange={setModel}
        onEffortChange={setEffort}
        onCapTextChange={setCapText}
        onCancel={run ? () => setPickRun(null) : undefined}
        onStart={() => handleStart()}
        showReReview={showReReviewStart(detail, session)}
        onReReview={() => handleStart(true)}
      />
      {dialog}
    </PrDetail>
  );
}
