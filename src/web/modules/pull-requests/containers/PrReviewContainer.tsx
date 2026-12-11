import { type ComponentProps, useEffect, useRef, useState } from "react";
import { nowMs } from "../../../../shared/format-age.js";
import type {
  FindingCode,
  FindingDecision,
  PostPreview,
  PrReviewSession,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import type { ReviewEvent } from "../../../../shared/pr-review-payload.js";
import { bindShortcuts } from "../../../../shared/shortcuts.js";
import type { ProviderResult } from "../../../../shared/types.js";
import {
  CAROUSEL_QUERY,
  NARROW_QUERY,
} from "../../../../shared/media-queries.js";
import { useMediaQuery } from "@/components/ui/hooks/use-media-query";
import { useShortcuts } from "@/components/ui/hooks/use-shortcuts";
import { PrDetail } from "@/modules/pull-requests/components/PrDetail";
import { PrFindingCode } from "@/modules/pull-requests/components/PrFindingCode";
import { PrFindingStage } from "@/modules/pull-requests/components/PrFindingStage";
import { PrFindingTable } from "@/modules/pull-requests/components/PrFindingTable";
import { PrPassStrip } from "@/modules/pull-requests/components/PrPassStrip";
import { PrReviewConfirm } from "@/modules/pull-requests/components/PrReviewConfirm";
import {
  type PassView,
  PrReviewFindings,
} from "@/modules/pull-requests/components/PrReviewFindings";
import { PrReviewContext } from "@/modules/pull-requests/components/PrReviewContext";
import { PrReviewRunning } from "@/modules/pull-requests/components/PrReviewRunning";
import { PrChatToggle } from "@/modules/pull-requests/components/PrChatToggle";
import { PrRaiseCap } from "@/modules/pull-requests/components/PrRaiseCap";
import { PrReviewSessionPanel } from "@/modules/pull-requests/components/PrReviewSessionPanel";
import { reviewFailureText } from "@/modules/pull-requests/domain/pr-error-copy";
import {
  capRefusal,
  doneCostLine,
  formatUsd,
  approveBlock,
  isRunActive,
  overCapNotice,
  parseCapUsd,
  runApproved,
  reviewContextLine,
  reviewScreen,
  reviewStage,
  runningCostLine,
  sessionStatusText,
  sessionStatusTone,
  sortBySeverity,
} from "@/modules/pull-requests/domain/pr-review";
import { nextFindingId } from "@/modules/pull-requests/domain/pr-review-findings";
import {
  CONFIRM_SHORTCUTS,
  PASS_SHORTCUTS,
  askDraft,
  canPost,
  currentFindingId,
  findingDecision,
  nextAfterDecision,
  passState,
  passTally,
  settlePending,
  stripSegments,
  toggledDecision,
  withDecision,
} from "@/modules/pull-requests/domain/pr-review-pass";
import {
  type PrReviewAction,
  prReviewActions,
  usePrReviewCallMutation,
  usePrReviewCodesQuery,
  usePrReviewSessionMutation,
} from "@/modules/pull-requests/queries/pull-requests-queries";
import { useSingleFlight } from "@/queries/single-flight";
import { PrReviewChatContainer } from "./PrReviewChatContainer";

const SCOPE_ID = "pr-review-pass";
const CONFIRM_SCOPE_ID = "pr-review-confirm";

interface PrReviewContainerProps {
  session: PrReviewSession;
  run: ReviewRun;
  header: Omit<ComponentProps<typeof PrDetail>, "children" | "chat">;
  onNotice: (text: string) => void;
  onChangeRepos: () => void;
}

export function PrReviewContainer({
  session,
  run,
  header,
  onNotice,
  onChangeRepos,
}: PrReviewContainerProps) {
  const gone = header.gone ?? null;
  const locked = gone !== null;
  const live = session.state !== "stopped";
  const active = isRunActive(run);
  const [now, setNow] = useState(nowMs);
  const [skip, setSkip] = useState(false);
  const [view, setView] = useState<PassView>("one");
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<Record<string, FindingDecision>>({});
  const [confirm, setConfirm] = useState<PostPreview | null>(null);
  const [confirmId, setConfirmId] = useState("");
  const postingRef = useRef(false);
  const decideTokens = useRef<{ last: number; owners: Record<string, number> }>(
    { last: 0, owners: {} },
  );
  const [summary, setSummary] = useState("");
  const [event, setEvent] = useState<ReviewEvent>("COMMENT");
  const [capText, setCapText] = useState(formatUsd(run.capUsd * 2));
  const [error, setError] = useState<string | null>(null);
  const [capError, setCapError] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [askPreset, setAskPreset] = useState<{ text: string } | null>(null);
  const narrow = useMediaQuery(CAROUSEL_QUERY);
  const phone = useMediaQuery(NARROW_QUERY);
  const [chatShownFor, setChatShownFor] = useState<string | null>(null);
  if (
    !narrow &&
    session.runtime === "stream" &&
    reviewScreen(session) === "running" &&
    chatShownFor !== run.id
  ) {
    setChatShownFor(run.id);
    setChatOpen(true);
  }

  const stop = usePrReviewSessionMutation();
  const again = usePrReviewSessionMutation();
  const cap = usePrReviewSessionMutation();
  const decideMutation = usePrReviewSessionMutation();
  const edit = usePrReviewSessionMutation();
  const call = usePrReviewCallMutation<null>();
  const recheck = useSingleFlight(call.mutate);
  const preview = usePrReviewCallMutation<PostPreview>();
  const post = usePrReviewCallMutation<unknown>();
  const codes = usePrReviewCodesQuery(
    session.id,
    run.id,
    run.findings.map((f) => f.id),
    session.latestHeadSha,
  );

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(nowMs()), 1_000);
    return () => clearInterval(timer);
  }, [active]);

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
  const sorted = sortBySeverity(run.findings);
  const ids = sorted.map((f) => f.id);
  const state = Object.entries(pending).reduce(
    (acc, [id, decision]) => withDecision(acc, [id], decision),
    passState(run, session.posts),
  );
  const tally = passTally(sorted, state);
  const approved = runApproved(session, run.id);
  const finished = run.status === "done";
  const approvable = !session.isMine && !approved && finished;
  const postable = canPost({
    toPost: tally.toPost.length,
    approvable,
    blocked: editing !== null,
    locked,
  });
  const currentId = currentFindingId(sorted, state, chosenId);
  const current = sorted.find((f) => f.id === currentId);
  const stage = reviewStage(session, run);
  const capUsd = parseCapUsd(capText);
  const capProblem = capRefusal(capText, run);

  function moveAfter(id: string, decision: FindingDecision, from: string) {
    const next = nextAfterDecision(
      sorted,
      withDecision(state, [id], decision),
      from,
    );
    setChosenId(next ?? from);
  }

  function decide(
    findingIds: string[],
    decision: FindingDecision,
    from?: string,
  ) {
    if (findingIds.length === 0) return;
    setError(null);
    if (from !== undefined && decision !== "none") {
      moveAfter(from, decision, from);
    }
    const tokens = decideTokens.current;
    const token = ++tokens.last;
    for (const id of findingIds) tokens.owners[id] = token;
    setPending((p) => ({
      ...p,
      ...Object.fromEntries(findingIds.map((id) => [id, decision])),
    }));
    void decideMutation
      .mutateAsync(
        prReviewActions.decide(session.id, run.id, { findingIds, decision }),
      )
      .then((result) => report(result))
      .finally(() => setPending((p) => settlePending(p, tokens.owners, token)));
  }

  function press(id: string, pressed: "keep" | "dismiss") {
    decide([id], toggledDecision(findingDecision(id, state), pressed), id);
  }

  function startEdit(id: string) {
    const finding = sorted.find((f) => f.id === id);
    if (!finding || state.posted.has(id)) return;
    setChosenId(id);
    setView("one");
    setEditing(id);
    setDraft(run.edits[id] ?? finding.comment);
  }

  async function saveEdit() {
    const finding = sorted.find((f) => f.id === editing);
    if (!finding || draft.trim() === "" || edit.isPending) return;
    if (draft.trim() === finding.comment.trim() && !(finding.id in run.edits)) {
      setEditing(null);
      decide([finding.id], "keep", finding.id);
      return;
    }
    setError(null);
    const result = await edit.mutateAsync(
      prReviewActions.comment(ref(finding.id), draft),
    );
    if (!report(result)) return;
    setEditing(null);
    moveAfter(finding.id, "keep", finding.id);
  }

  function step(by: 1 | -1) {
    const next = nextFindingId(ids, currentId, by);
    if (next === null) return;
    setEditing(null);
    setChosenId(next);
  }

  function show(next: PassView) {
    setEditing(null);
    setView(next);
  }

  function open(id: string) {
    setChosenId(id);
    show("one");
  }

  function closeChat() {
    setChatOpen(false);
    setAskPreset(null);
  }

  function ask(id: string) {
    setChosenId(id);
    const finding = run.findings.find((f) => f.id === id);
    if (session.runtime === "stream" && finding) {
      setAskPreset({ text: askDraft(finding) });
      setChatOpen(true);
    } else
      onNotice(
        "This review runs in a terminal session from before the update. Run it again to continue in the chat.",
      );
  }

  function runAgain() {
    send(again, prReviewActions.again(session));
  }

  async function openConfirm() {
    if (!postable || preview.isPending) return;
    setError(null);
    const result = await preview.mutateAsync(
      prReviewActions.postPreview(session.id, {
        runId: run.id,
        findingIds: tally.toPost,
      }),
    );
    if (report(result) && result.ok) {
      setConfirmId(
        Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join(""),
      );
      setEvent("COMMENT");
      setConfirm(result.data);
    }
  }

  function closeConfirm() {
    setError(null);
    setConfirm(null);
  }

  async function confirmPost() {
    if (postingRef.current || !confirm) return;
    postingRef.current = true;
    setError(null);
    const result = await post
      .mutateAsync(
        prReviewActions.post(session.id, {
          runId: run.id,
          findingIds: [...confirm.inline, ...confirm.body].map(
            (item) => item.findingId,
          ),
          confirmId,
          event,
          ...(summary.trim() ? { summary: summary.trim() } : {}),
        }),
      )
      .finally(() => {
        postingRef.current = false;
      });
    const where = `${session.owner}/${session.repo}#${session.number}`;
    if (
      !report(
        result,
        event === "APPROVE"
          ? `Approved ${where}.`
          : `Posted one review on ${where}.`,
      )
    ) {
      return;
    }
    setConfirm(null);
    setSummary("");
  }

  const running = reviewScreen(session) === "running" && !skip;
  const onStage = confirm === null && !running && editing === null;
  const oneView = onStage && view === "one" && current !== undefined;
  const decidable = oneView && !state.posted.has(current.id) && !locked;
  useShortcuts(
    bindShortcuts(PASS_SHORTCUTS, {
      ...(decidable && {
        k: () => press(current.id, "keep"),
        e: () => startEdit(current.id),
        d: () => press(current.id, "dismiss"),
      }),
      ...(oneView && {
        ...(!locked && { a: () => ask(current.id) }),
        ArrowLeft: () => step(-1),
        ArrowRight: () => step(1),
      }),
      ...(onStage &&
        sorted.length > 0 && {
          "1": () => show("one"),
          "2": () => show("all"),
        }),
      ...(onStage && postable && { p: () => void openConfirm() }),
    }),
    { menuOpen: false, scopeId: SCOPE_ID, enabled: onStage },
  );
  useShortcuts(bindShortcuts(CONFIRM_SHORTCUTS, { Escape: closeConfirm }), {
    menuOpen: false,
    scopeId: CONFIRM_SCOPE_ID,
    enabled: confirm !== null && !post.isPending,
  });

  if (confirm) {
    return (
      <PrDetail {...header}>
        {!phone && (
          <PrPassStrip
            segments={stripSegments(sorted, state, null)}
            undecided={tally.undecided}
            tail={
              <span className="text-xs text-muted-foreground tabular-nums">
                {tally.kept} kept, {tally.dismissed} dismissed, {tally.edited}{" "}
                edited
              </span>
            }
          />
        )}
        <div id={CONFIRM_SCOPE_ID} className="@container">
          <PrReviewConfirm
            number={session.number}
            runHeadSha={run.headSha}
            preview={locked ? { ...confirm, prOpen: false } : confirm}
            findings={run.findings}
            edited={new Set(Object.keys(run.edits))}
            summary={summary}
            event={event}
            approveBlocked={approveBlock({
              mine: session.isMine,
              approved,
              finished,
              prOpen: confirm.prOpen && !locked,
              headMatches: confirm.headMatches,
            })}
            posting={post.isPending}
            onEventChange={setEvent}
            error={error}
            onSummaryChange={setSummary}
            onConfirm={() => void confirmPost()}
            onBack={closeConfirm}
          />
        </div>
      </PrDetail>
    );
  }

  const onStream = session.runtime === "stream";
  const raiseCap = (label: string, inChat: boolean) => (
    <PrRaiseCap
      capText={capText}
      capValid={capProblem === null && !locked}
      refusal={cap.isPending ? null : capProblem}
      raising={cap.isPending}
      label={label}
      error={inChat ? capError : null}
      onCapTextChange={setCapText}
      onRaiseCap={() => {
        if (capUsd === null) return;
        setError(null);
        setCapError(null);
        void cap
          .mutateAsync(prReviewActions.cap(session.id, capUsd))
          .then((result) => {
            if (result.ok) setCapText(formatUsd(capUsd * 2));
            else if (inChat) setCapError(reviewFailureText(result));
            else setError(reviewFailureText(result));
          });
      }}
    />
  );
  const chat = onStream
    ? {
        open: chatOpen,
        narrow,
        onClose: closeChat,
        panel: (
          <PrReviewSessionPanel
            status={sessionStatusText(session)}
            tone={sessionStatusTone(session)}
            live={live}
            stopping={stop.isPending}
            onStop={() => send(stop, prReviewActions.stop(session.id))}
            onClose={closeChat}
          >
            <PrReviewChatContainer
              session={session}
              run={run}
              shown={chatOpen}
              raiseCap={raiseCap("Raise cap", true)}
              preset={askPreset}
              gone={gone}
            />
          </PrReviewSessionPanel>
        ),
      }
    : undefined;
  const chatToggle = onStream ? (
    <PrChatToggle
      label={sessionStatusText(session)}
      tone={sessionStatusTone(session)}
      open={chatOpen}
      compact={phone || chatOpen}
      onToggle={() => (chatOpen ? closeChat() : setChatOpen(true))}
    />
  ) : null;

  const context = (
    <PrReviewContext
      line={reviewContextLine(session, run)}
      onChange={running || active || locked ? undefined : onChangeRepos}
    />
  );

  if (running) {
    return (
      <PrDetail {...header} chat={chat}>
        <PrReviewRunning
          run={run}
          context={context}
          costLine={runningCostLine(run, now, session.turnCostUsd)}
          live={live}
          locked={locked}
          stopping={stop.isPending}
          raiseCap={raiseCap("Raise cap and continue", false)}
          runningAgain={again.isPending}
          error={error}
          onCancel={() => send(stop, prReviewActions.stop(session.id))}
          onRunAgain={runAgain}
          onSkip={() => setSkip(true)}
          chat={chatToggle}
        />
      </PrDetail>
    );
  }

  const index = current ? ids.indexOf(current.id) : -1;
  const phoneBar = phone && sorted.length > 0;
  const code: FindingCode | undefined =
    current && codes.data
      ? (codes.data.codes[current.id] ??
        (codes.isPlaceholderData ? undefined : { kind: "unknown" }))
      : undefined;
  return (
    <PrDetail
      {...header}
      chat={chat}
      onBack={phoneBar ? undefined : header.onBack}
    >
      <PrReviewFindings
        scopeId={SCOPE_ID}
        number={session.number}
        phone={phone}
        view={view}
        stage={stage}
        costLine={doneCostLine(run, now)}
        overCap={overCapNotice(run)}
        context={context}
        runError={run.error}
        findingsError={run.findingsError}
        error={error}
        segments={stripSegments(
          sorted,
          state,
          view === "one" ? currentId : null,
        )}
        tally={tally}
        position={index >= 0 ? `${index + 1} of ${sorted.length}` : null}
        postBlocked={editing !== null}
        locked={locked}
        approvable={approvable}
        approved={approved}
        approveBlocked={approveBlock({
          mine: session.isMine,
          approved,
          finished,
          prOpen: !locked,
          headMatches: true,
        })}
        raiseCap={
          stage.kind === "capped" && live && !locked
            ? raiseCap("Raise cap and continue", false)
            : undefined
        }
        previewing={preview.isPending}
        runningAgain={again.isPending}
        onBack={header.onBack}
        onView={show}
        onJump={open}
        onPost={() => void openConfirm()}
        onRunAgain={runAgain}
        chat={chatToggle}
      >
        {view === "all" ? (
          <PrFindingTable
            findings={sorted}
            state={state}
            texts={run.edits}
            locked={locked}
            onOpen={open}
            onEdit={startEdit}
            onDecide={(findingIds, decision) => decide(findingIds, decision)}
          />
        ) : current ? (
          <PrFindingStage
            finding={current}
            decision={findingDecision(current.id, state)}
            posted={state.posted.has(current.id)}
            locked={locked}
            inBody={code?.kind === "outside-diff"}
            text={run.edits[current.id] ?? current.comment}
            code={
              <PrFindingCode
                file={current.file}
                line={current.line}
                code={code}
                failed={code === undefined && codes.isError}
              />
            }
            editing={editing === current.id}
            draft={draft}
            saving={edit.isPending}
            index={index}
            total={sorted.length}
            onDraftChange={setDraft}
            onEdit={() => startEdit(current.id)}
            onSaveEdit={() => void saveEdit()}
            onCancelEdit={() => setEditing(null)}
            onKeep={() => press(current.id, "keep")}
            onDismiss={() => press(current.id, "dismiss")}
            onAsk={() => ask(current.id)}
            onRecheck={() => {
              setError(null);
              recheck(prReviewActions.recheck(ref(current.id)), {
                onSuccess: (result) => {
                  if (
                    report(result, "Sent the recheck to the session.") &&
                    session.runtime === "stream"
                  )
                    setChatOpen(true);
                },
              });
            }}
            onPrevious={() => step(-1)}
            onNext={() => step(1)}
          />
        ) : null}
      </PrReviewFindings>
    </PrDetail>
  );
}
