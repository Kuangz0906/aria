export const CONSECUTIVE_FAILURE_LIMIT = 5;

export interface FailureState {
  readonly consecutiveFailures: number;
}

export type FailureDecision =
  | { state: FailureState; action: 'skip'; reason: 'track' }
  | { state: FailureState; action: 'stop'; reason: 'limit' }
  | { state: FailureState; action: 'stop'; reason: 'no-next' };

export const INITIAL_FAILURE_STATE: FailureState = { consecutiveFailures: 0 };

export function resetFailures(): FailureState {
  return { consecutiveFailures: 0 };
}

export function recordSuccess(): FailureState {
  return resetFailures();
}

export function recordFailure(state: FailureState, hasNext: boolean): FailureDecision {
  const next = { consecutiveFailures: state.consecutiveFailures + 1 };
  if (next.consecutiveFailures >= CONSECUTIVE_FAILURE_LIMIT) {
    return { state: next, action: 'stop', reason: 'limit' };
  }
  if (!hasNext) {
    return { state: next, action: 'stop', reason: 'no-next' };
  }
  return { state: next, action: 'skip', reason: 'track' };
}
