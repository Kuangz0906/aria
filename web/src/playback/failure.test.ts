import { describe, expect, it } from 'vitest';
import {
  CONSECUTIVE_FAILURE_LIMIT,
  INITIAL_FAILURE_STATE,
  recordFailure,
  recordSuccess,
  resetFailures,
} from './failure.ts';

describe('playback failure policy', () => {
  it('skips the first four failures with an increasing consecutive count', () => {
    let state = INITIAL_FAILURE_STATE;
    for (let count = 1; count < CONSECUTIVE_FAILURE_LIMIT; count += 1) {
      const decision = recordFailure(state, true);
      expect(decision).toEqual({
        state: { consecutiveFailures: count },
        action: 'skip',
        reason: 'track',
      });
      state = decision.state;
    }
  });

  it('stops on the fifth consecutive failure before trying another track', () => {
    let state = resetFailures();
    for (let count = 1; count < CONSECUTIVE_FAILURE_LIMIT; count += 1) {
      state = recordFailure(state, true).state;
    }

    expect(recordFailure(state, true)).toEqual({
      state: { consecutiveFailures: 5 },
      action: 'stop',
      reason: 'limit',
    });
  });

  it('stops immediately when there is no next playable track', () => {
    expect(recordFailure(INITIAL_FAILURE_STATE, false)).toEqual({
      state: { consecutiveFailures: 1 },
      action: 'stop',
      reason: 'no-next',
    });
  });

  it('resets the consecutive count after a successful playback or explicit reset', () => {
    const failedFour = recordFailure(
      recordFailure(
        recordFailure(recordFailure(INITIAL_FAILURE_STATE, true).state, true).state,
        true,
      ).state,
      true,
    ).state;

    expect(failedFour.consecutiveFailures).toBe(4);
    expect(recordSuccess()).toEqual({ consecutiveFailures: 0 });
    expect(resetFailures()).toEqual({ consecutiveFailures: 0 });
  });
});
