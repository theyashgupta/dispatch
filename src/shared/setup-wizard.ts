export const SETUP_STEPS = [
  "welcome",
  "linear",
  "sources",
  "workspace",
  "finish",
] as const;

export type SetupStep = (typeof SETUP_STEPS)[number];

export function shouldOpenSetupWizard(status: {
  needsKey: boolean;
  onboardingDone: boolean;
}): boolean {
  return status.needsKey && !status.onboardingDone;
}

/**
 * Decides whether a load writes onboardingDone without showing the wizard.
 *
 * @remarks Without the flag, a later disconnect would open it on boot for a long-time user.
 */
export function shouldMarkOnboardingDone(status: {
  needsKey: boolean;
  onboardingDone: boolean;
}): boolean {
  return !status.needsKey && !status.onboardingDone;
}

export function canGoNext(step: SetupStep, linearConnected: boolean): boolean {
  return step !== "linear" || linearConnected;
}

export function nextStep(step: SetupStep, linearConnected: boolean): SetupStep {
  if (!canGoNext(step, linearConnected)) return step;
  const i = SETUP_STEPS.indexOf(step);
  return SETUP_STEPS[Math.min(i + 1, SETUP_STEPS.length - 1)];
}

export function skipConnection(step: SetupStep): SetupStep {
  return step === "linear" ? nextStep(step, true) : step;
}

export function previousStep(step: SetupStep): SetupStep {
  return SETUP_STEPS[Math.max(SETUP_STEPS.indexOf(step) - 1, 0)];
}
