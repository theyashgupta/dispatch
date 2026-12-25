import type { LimitRecovery } from "../../../shared/limit-recovery.js";

interface RecoveryTools {
  now: () => number;
  setTimer: (task: () => Promise<void>, delay: number) => () => void;
  resume: (id: string, resetAt: string) => Promise<void>;
}

/**
 * Keep one wake per chat and ignore callbacks left over from an earlier schedule.
 *
 * @remarks Adapted from T3 Code UsageLimitRecoveryWorker. Long windows can exceed the maximum delay of a Node timer.
 */
export function recoveryTimers(tools: RecoveryTools) {
  const timers = new Map<
    string,
    { cancel: () => void; at: number; wake: () => Promise<void> }
  >();
  function cancel(id: string) {
    timers.get(id)?.cancel();
    timers.delete(id);
  }
  function schedule(
    id: string,
    recovery?: LimitRecovery,
    minimumDelay = 0,
  ): void {
    cancel(id);
    if (!recovery?.autoResume) return;
    const at = Date.parse(recovery.resetAt);
    if (!Number.isFinite(at)) return;
    const wake = async () => {
      if (timers.get(id)?.wake !== wake) return;
      cancel(id);
      if (tools.now() < at) return schedule(id, recovery);
      await tools.resume(id, recovery.resetAt);
    };
    const clear = tools.setTimer(
      wake,
      Math.min(2147483647, Math.max(minimumDelay, at - tools.now())),
    );
    timers.set(id, { cancel: clear, at, wake });
  }
  return {
    schedule,
    cancel,
    close: () => {
      for (const id of timers.keys()) cancel(id);
    },
    check: () => {
      for (const timer of [...timers.values()])
        if (timer.at <= tools.now()) void timer.wake();
    },
  };
}
