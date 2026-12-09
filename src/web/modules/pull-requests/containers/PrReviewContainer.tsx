import { type ComponentProps, useEffect, useRef, useState } from "react";
import { nowMs } from "../../../../shared/format-age.js";
import type {
  PostPreview,
  PrReviewSession,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import type { ProviderResult } from "../../../../shared/types.js";
import { CAROUSEL_QUERY } from "../../../../shared/media-queries.js";
import { useMediaQuery } from "@/components/ui/hooks/use-media-query";
import { PrDetail } from "@/modules/pull-requests/components/PrDetail";
import { PrReviewConfirm } from "@/modules/pull-requests/components/PrReviewConfirm";
import { PrReviewFindings } from "@/modules/pull-requests/components/PrReviewFindings";
import { PrReviewRunning } from "@/modules/pull-requests/components/PrReviewRunning";
import { PrReviewSessionPanel } from "@/modules/pull-requests/components/PrReviewSessionPanel";
import { PrTerminalToggle } from "@/modules/pull-requests/components/PrTerminalToggle";
import { useCommentSaver } from "@/modules/pull-requests/hooks/use-comment-saver";
import { reviewFailureText } from "@/modules/pull-requests/domain/pr-error-copy";
import {
  defaultSelection,
  doneCostLine,
  formatUsd,
  isRunActive,
  parseCapUsd,
  postedIds,
  reviewScreen,
  reviewStage,
  runningCostLine,
  sessionStatusText,
  sessionStatusTone,
  sortBySeverity,
  terminalSrc,
} from "@/modules/pull-requests/domain/pr-review";
import {
  type PrReviewAction,
  prReviewActions,
  usePrReviewCallMutation,
  usePrReviewSessionMutation,
  usePrReviewTerminalQuery,
} from "@/modules/pull-requests/queries/pull-requests-queries";

interface PrReviewContainerProps {
  session: PrReviewSession;
  run: ReviewRun;
  header: Omit<ComponentProps<typeof PrDetail>, "children" | "terminal">;
  onNotice: (text: string) => void;
}

export function PrReviewContainer({
  session,
  run,
  header,
  onNotice,
}: PrReviewContainerProps) {
  const live = session.state !== "stopped";
  const active = isRunActive(run);
  const [now, setNow] = useState(nowMs);
  const [skip, setSkip] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [selection, setSelection] = useState<string[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState<PostPreview | null>(null);
  const [confirmId, setConfirmId] = useState("");
  const postingRef = useRef(false);
  const [summary, setSummary] = useState("");
  const [capText, setCapText] = useState(formatUsd(run.capUsd * 2));
  const [error, setError] = useState<string | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const narrow = useMediaQuery(CAROUSEL_QUERY);

  const stop = usePrReviewSessionMutation();
  const again = usePrReviewSessionMutation();
  const cap = usePrReviewSessionMutation();
  const edit = usePrReviewSessionMutation();
  const call = usePrReviewCallMutation<null>();
  const preview = usePrReviewCallMutation<PostPreview>();
  const post = usePrReviewCallMutation<unknown>();
  const terminalQuery = usePrReviewTerminalQuery(
    session.id,
    session.state === "live" && terminalOpen,
  );

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(nowMs()), 1_000);
    return () => clearInterval(timer);
  }, [active]);

  const saver = useCommentSaver((findingId, comment) =>
    edit.mutateAsync(
      prReviewActions.comment(
        { id: session.id, runId: run.id, findingId },
        comment,
      ),
    ),
  );

  function report(result: ProviderResult<object>, done?: string): boolean {
    if (!result.ok) {
      setError(reviewFailureText(result));
      return false;
    }
    if (done) onNotice(done);
    return true;
  }

  function send(
    mutation: {
      mutateAsync: (action: PrReviewAction) => Promise<ProviderResult<object>>;
    },
    action: PrReviewAction,
    done?: string,
  ) {
    setError(null);
    void mutation.mutateAsync(action).then((result) => report(result, done));
  }

  const ref = (findingId: string) => ({
    id: session.id,
    runId: run.id,
    findingId,
  });
  const dismissed = new Set(run.dismissed);
  const findingIds = new Set(run.findings.map((f) => f.id));
  const selectedIds = (
    selection ?? defaultSelection(run, session.posts)
  ).filter((id) => findingIds.has(id) && !dismissed.has(id));
  const sorted = sortBySeverity(run.findings);
  const capUsd = parseCapUsd(capText);

  function runAgain() {
    send(
      again,
      live
        ? prReviewActions.runAgain(session.id)
        : prReviewActions.start({
            owner: session.owner,
            repo: session.repo,
            number: session.number,
            playbook: run.playbook,
            model: run.model,
            effort: run.effort,
            capUsd: run.capUsd,
          }),
    );
  }

  async function openConfirm() {
    setError(null);
    await saver.flush();
    const result = await preview.mutateAsync(
      prReviewActions.postPreview(session.id, {
        runId: run.id,
        findingIds: selectedIds,
      }),
    );
    if (report(result) && result.ok) {
      setConfirmId(
        Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join(""),
      );
      setConfirm(result.data);
    }
  }

  async function confirmPost() {
    if (postingRef.current) return;
    postingRef.current = true;
    setError(null);
    const result = await post
      .mutateAsync(
        prReviewActions.post(session.id, {
          runId: run.id,
          findingIds: selectedIds,
          confirmId,
          ...(summary.trim() ? { summary: summary.trim() } : {}),
        }),
      )
      .finally(() => {
        postingRef.current = false;
      });
    if (
      !report(
        result,
        `Posted one review on ${session.owner}/${session.repo}#${session.number}.`,
      )
    ) {
      return;
    }
    setConfirm(null);
    setSummary("");
    setSelection(null);
  }

  const status = sessionStatusText(session);
  const tone = sessionStatusTone(session);
  const terminal = {
    open: terminalOpen,
    narrow,
    onClose: () => setTerminalOpen(false),
    panel: (
      <PrReviewSessionPanel
        tmuxSession={session.tmuxSession}
        status={status}
        tone={tone}
        number={session.number}
        live={live}
        terminalSrc={
          terminalQuery.data && !terminalQuery.isFetching
            ? terminalSrc(terminalQuery.data)
            : null
        }
        onReconnect={() => void terminalQuery.refetch()}
        terminalError={terminalQuery.error ? terminalQuery.error.message : null}
        stopping={stop.isPending}
        onStop={() => send(stop, prReviewActions.stop(session.id))}
        onClose={() => setTerminalOpen(false)}
      />
    ),
  };
  const toggle = (
    <PrTerminalToggle
      label={status}
      tone={tone}
      open={terminalOpen}
      onToggle={() => setTerminalOpen((value) => !value)}
    />
  );

  if (confirm) {
    return (
      <PrDetail {...header} terminal={terminal}>
        <PrReviewConfirm
          number={session.number}
          author={session.author}
          runHeadSha={run.headSha}
          preview={confirm}
          summary={summary}
          posting={post.isPending}
          error={error}
          onSummaryChange={setSummary}
          onConfirm={() => void confirmPost()}
          onBack={() => {
            setError(null);
            setConfirm(null);
          }}
        />
      </PrDetail>
    );
  }

  if (reviewScreen(session) === "running" && !skip) {
    return (
      <PrDetail {...header} terminal={terminal}>
        <PrReviewRunning
          run={run}
          costLine={runningCostLine(run, now)}
          live={live}
          stopping={stop.isPending}
          capText={capText}
          capValid={capUsd !== null && capUsd > run.capUsd}
          raising={cap.isPending}
          error={error}
          onCancel={() => send(stop, prReviewActions.stop(session.id))}
          onCapTextChange={setCapText}
          onRaiseCap={() => {
            if (capUsd !== null)
              send(cap, prReviewActions.cap(session.id, capUsd));
          }}
          onSkip={() => setSkip(true)}
          terminal={toggle}
        />
      </PrDetail>
    );
  }

  return (
    <PrDetail {...header} terminal={terminal}>
      <PrReviewFindings
        run={run}
        stage={reviewStage(session, run)}
        terminal={toggle}
        costLine={doneCostLine(run, now)}
        findings={showAll ? sorted : sorted.filter((f) => !dismissed.has(f.id))}
        hidden={sorted.filter((f) => dismissed.has(f.id))}
        showAll={showAll}
        selected={new Set(selectedIds)}
        posted={postedIds(run, session.posts)}
        dismissed={dismissed}
        texts={{ ...run.edits, ...drafts }}
        runningAgain={again.isPending}
        previewing={preview.isPending}
        error={error}
        onToggleShowAll={() => setShowAll((value) => !value)}
        onSelect={(id, on) =>
          setSelection(
            on ? [...selectedIds, id] : selectedIds.filter((x) => x !== id),
          )
        }
        onSelectMany={(ids, on) =>
          setSelection(
            on
              ? [...new Set([...selectedIds, ...ids])]
              : selectedIds.filter((x) => !ids.includes(x)),
          )
        }
        onTextChange={(id, text) => {
          setDrafts((current) => ({ ...current, [id]: text }));
          saver.schedule(id, text);
        }}
        onAsk={(id) => {
          setTerminalOpen(true);
          send(
            call,
            prReviewActions.ask(ref(id)),
            "The question starts in the terminal prompt. Finish it there.",
          );
        }}
        onRecheck={(id) =>
          send(
            call,
            prReviewActions.recheck(ref(id)),
            "Sent the recheck to the session.",
          )
        }
        onDismiss={(id, value) =>
          send(edit, prReviewActions.dismiss(ref(id), value))
        }
        onRunAgain={runAgain}
        onReview={() => void openConfirm()}
      />
    </PrDetail>
  );
}
