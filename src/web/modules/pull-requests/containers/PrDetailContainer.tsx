import { type ReactNode, useEffect, useState } from "react";
import type { PrRow } from "../../../../shared/pr-rows.js";
import {
  lastFullRun,
  prReviewSessionId,
  type ReviewExtraRepo,
} from "../../../../shared/pr-review.js";
import { formatAge, nowMs } from "../../../../shared/format-age.js";
import { bindShortcuts } from "../../../../shared/shortcuts.js";
import { isWebUrl } from "../../../../shared/web-url.js";
import { useShortcuts } from "@/components/ui/hooks/use-shortcuts";
import { useSingleFlight } from "@/queries/single-flight";
import { prLookupFailure } from "@/modules/pull-requests/domain/pr-lookup";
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
import { reviewFailureText } from "@/modules/pull-requests/domain/pr-error-copy";
import {
  DEFAULT_CAP_TEXT,
  isMine,
  lastRun,
  parseCapUsd,
  REVIEW_MODELS,
  reviewScreen,
  reviewStartAccount,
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
  kept: string | null;
  pending: boolean;
  error: string | null;
  refusal: string | null;
  reviewAccount: string | undefined;
  onFolderChange: () => Promise<unknown>;
  onStart: (picked: ReviewStartPicked) => void;
  onClose: () => void;
}) => ReactNode;

interface PrDetailContainerProps {
  chatLayout: ReviewChatLayout;
  row: PrRow;
  login: string | null;
  scopeId: string;
  pickRun: string | null;
  onPickRun: (id: string | null) => void;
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
  pickRun,
  onPickRun,
  pinned,
  onBack,
  onNotice,
  onGone,
  renderStartDialog,
}: PrDetailContainerProps) {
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
  } = usePullRequestQuery(row.owner, row.name, row.number);
  const detail = result?.ok ? result.detail : null;
  const id = prReviewSessionId(row.owner, row.name, row.number);
  const { data: session } = usePrReviewQuery(id);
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

  async function startPicked(picked: ReviewStartPicked) {
    setRefusal(null);
    const settings =
      reviewing && run
        ? {
            playbook: (session && lastFullRun(session)?.playbook) || playbook,
            model: run.model,
            effort: run.effort,
            capUsd: run.capUsd,
          }
        : capUsd === null
          ? null
          : { playbook, model, effort, capUsd };
    if (settings === null || start.isPending) return;
    const refused = startRefusal(run);
    if (refused !== null) {
      setError(refused);
      return;
    }
    setError(null);
    const live = session && session.state !== "stopped" ? session : null;
    if (
      mode === "review" &&
      (!settings.playbook.trim() ||
        !playbooks?.some((p) => p.name === settings.playbook))
    ) {
      setError(reviewFailureText({ error: "playbook-needed" }));
      return;
    }
    if (live && mode === "review") {
      const stopped = await start.mutateAsync(prReviewActions.stop(live.id));
      if (!stopped.ok) {
        setError(reviewFailureText(stopped));
        return;
      }
    }
    submitStart(
      live && mode === "re-review"
        ? prReviewActions.reReview(live.id)
        : prReviewActions.start({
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
          }),
      {
        onSuccess: (outcome) => {
          if (outcome.ok) {
            onPickRun(null);
            setDialogOpen(false);
            return;
          }
          if (outcome.error === "nothing-to-re-review") {
            setDialogOpen(false);
            onNotice(reviewFailureText(outcome));
            return;
          }
          setError(reviewFailureText(outcome));
          setRefusal(outcome.error);
        },
      },
    );
  }

  const dialog =
    dialogOpen && detail
      ? renderStartDialog({
          title: `${row.repo}#${row.number}`,
          repository: `${row.owner}/${row.name}`,
          base: detail.base,
          clones:
            clones.data === undefined || clones.isFetching
              ? null
              : clones.data.clones.map((c) => c.path),
          kept: clones.data?.selected ?? null,
          pending: start.isPending,
          error:
            error ??
            (clones.isError
              ? `Couldn't read the local clones of ${row.owner}/${row.name}.`
              : null),
          refusal: error === null ? null : refusal,
          reviewAccount: reviewStartAccount(session),
          onFolderChange: () => clones.refetch(),
          onStart: (picked) => void startPicked(picked),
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
          onFullStart={() => onPickRun(run.id)}
          onChangeRepos={() => {
            setMode(run.kind ?? "review");
            setError(null);
            setDialogOpen(true);
          }}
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
        onCancel={run ? () => onPickRun(null) : undefined}
        onStart={() => handleStart()}
        onReReview={() => handleStart(true)}
      />
      {dialog}
    </PrDetail>
  );
}
