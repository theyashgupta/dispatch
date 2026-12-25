export interface LimitRecoveryUpdate {
  resetAt: string;
  autoResume: boolean;
}

export interface LimitRecovery extends LimitRecoveryUpdate {
  retries?: number;
}

const BACKOFF_MINUTES = [2, 5, 15];

/**
 * Only a refused continuation inherits the person's permission to retry.
 *
 * @remarks Adapted from T3 Code usageLimitRecoveryResetAt and refusedContinuationRetryAt. A stale provider time must never cause an immediate retry loop.
 */
export function nextRecovery(
  resetAt: string | undefined,
  now: number,
  continuation?: LimitRecovery,
): LimitRecovery | undefined {
  if (resetAt && Date.parse(resetAt) > now)
    return continuation?.autoResume
      ? { resetAt, autoResume: true, retries: 0 }
      : { resetAt, autoResume: false };
  if (!continuation?.autoResume) return undefined;
  const retries = continuation.retries ?? 0;
  const minutes = BACKOFF_MINUTES[retries];
  if (minutes === undefined) return { ...continuation, autoResume: false };
  return {
    resetAt: new Date(now + minutes * 60000).toISOString(),
    autoResume: true,
    retries: retries + 1,
  };
}
