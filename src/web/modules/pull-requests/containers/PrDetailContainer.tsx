import { type ReactNode, useEffect, useState } from "react";
import { parseBoardKey } from "../../../../shared/board-key.js";
import type { PrRow } from "../../../../shared/pr-rows.js";
import {
  prReviewSessionId,
  type ReviewExtraRepo,
} from "../../../../shared/pr-review.js";
import type { BoardKey } from "../../../../shared/types.js";
import { formatAge, nowMs } from "../../../../shared/format-age.js";
import { bindShortcuts } from "../../../../shared/shortcuts.js";
import { isWebUrl } from "../../../../shared/web-url.js";
import { useShortcuts } from "@/components/ui/hooks/use-shortcuts";
import { useSingleFlight } from "@/queries/single-flight";
import { useFolderBrowser } from "@/queries/workspace-folders-queries";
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
  cloneChoice,
  cloneStartBlock,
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
  useConnectCloneMutation,
  useMergePullRequestMutation,
  usePrReviewQuery,
  usePrReviewSessionMutation,
  usePullRequestQuery,
  useReviewClonesQuery,
  useReviewPlaybooksQuery,
} from "@/modules/pull-requests/queries/pull-requests-queries";
import { PrReviewContainer } from "./PrReviewContainer";

export type RepoPickerSlot = (props: {
  board: BoardKey;
  clonePath: string;
  onChange: (repos: ReviewExtraRepo[]) => void;
}) => ReactNode;

interface PrDetailContainerProps {
  row: PrRow;
  login: string | null;
  scopeId: string;
  pinned: boolean;
  onBack?: () => void;
  onNotice: (text: string) => void;
  onGone: (isGone: boolean) => void;
  renderRepoPicker: RepoPickerSlot;
}

export function PrDetailContainer({
  row,
  login,
  scopeId,
  pinned,
  onBack,
  onNotice,
  onGone,
  renderRepoPicker,
}: PrDetailContainerProps) {
  const [playbookChoice, setPlaybookChoice] = useState<string | null>(null);
  const [model, setModel] = useState<string>(REVIEW_MODELS[0].id);
  const [effort, setEffort] = useState("high");
  const [capText, setCapText] = useState(DEFAULT_CAP_TEXT);
  const [error, setError] = useState<string | null>(null);
  const [mergeSha, setMergeSha] = useState<string | null>(null);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [selectError, setSelectError] = useState<string | null>(null);
  const [reposOpen, setReposOpen] = useState(false);
  const [extraRepos, setExtraRepos] = useState<ReviewExtraRepo[]>([]);
  const merge = useMergePullRequestMutation();
  const connect = useConnectCloneMutation();
  const browser = useFolderBrowser();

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
  const gone = prGone(detail, session);
  const run = lastRun(session);
  const reviewing =
    session !== undefined &&
    run !== undefined &&
    reviewScreen(session) !== "main";
  const clones = useReviewClonesQuery(row.owner, row.name, !reviewing);
  const choice = cloneChoice(clones.data, clones.isError);
  const cloneBlock = cloneStartBlock(choice);
  const clonePath = choice.selected?.path;
  const cloneBoard = choice.selected
    ? parseBoardKey(choice.selected.boardKey)
    : null;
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
    merge.mutate(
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
    title: row.title,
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

  useShortcuts(bindShortcuts(PR_START_SHORTCUTS, { r: handleStart }), {
    menuOpen: false,
    scopeId,
    enabled: !reviewing && gone === null,
  });

  function handleStart() {
    if (
      capUsd === null ||
      playbook === "" ||
      gone !== null ||
      cloneBlock !== null
    ) {
      return;
    }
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
        ...(clonePath === undefined ? {} : { clonePath }),
        ...(extraRepos.length === 0 ? {} : { extraRepos }),
      }),
      {
        onSuccess: (outcome) => {
          if (!outcome.ok) setError(reviewFailureText(outcome));
        },
      },
    );
  }

  async function connectClone(path: string): Promise<string | null> {
    const result = await connect.mutateAsync({
      owner: row.owner,
      repo: row.name,
      path,
    });
    return result.ok ? null : reviewFailureText(result);
  }

  function selectClone(path: string) {
    setSelectError(null);
    setExtraRepos([]);
    void connectClone(path).then(setSelectError);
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
        clone={{
          choice,
          repository: `${row.owner}/${row.name}`,
          selecting: connect.isPending,
          selectError,
          browser,
          reposOpen,
          repoPicker:
            clonePath !== undefined && cloneBoard !== null ? (
              <div key={clonePath}>
                {renderRepoPicker({
                  board: cloneBoard,
                  clonePath,
                  onChange: setExtraRepos,
                })}
              </div>
            ) : null,
          onSelect: selectClone,
          onConnect: connectClone,
          onRetry: () => void clones.refetch(),
          onReposOpenChange: (open) => {
            setReposOpen(open);
            if (!open) setExtraRepos([]);
          },
        }}
        blocked={cloneBlock !== null}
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
        helper={
          cloneBlock ??
          startHelperText({
            mine,
            playbookSlug: playbooks?.find((p) => p.name === playbook)?.slug,
            headSha: detail?.headSha ?? null,
          })
        }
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
