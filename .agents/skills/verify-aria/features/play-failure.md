# Playback failure handling

When a stream request fails, media playback fails, or the user clicks a grey `playable=false` card, Aria shows a failure notice and continues with the next playable track in queue order. Five consecutive failed attempts stop playback on the fifth failed track, without requesting or playing the sixth.

## Sub-features

- `failure-auto-skip` A failed attempt shows `《歌名》无法播放，已跳到下一首`, advances one queue slot and starts the next track. The failed track is not requested again during that skip.
- `failure-notice-persistence` The notice has its own 2500 ms lifetime. Entering `loading` or `playing` for the auto-selected next track does not clear it, and a later failure replaces the text and restarts the timer.
- `failure-fifth-stop` Consecutive failures 1 through 4 auto-skip. Failure 5 leaves the fifth failed track selected with status `failed`, pauses audio and shows `连续 5 首无法播放，已暂停，请检查账号或网络`. Track 6 has zero stream requests and zero `playing` events.
- `failure-success-reset` A track that reaches `playing` resets the consecutive counter. Manual play, next, previous, retry and stop also reset it so the user can try again after the threshold stop.
- `failure-single-track` A one-playable-track queue stops after its first failure instead of retrying the same song five times.
- `failure-local-unplayable` Clicking a grey card never requests its stream. A notice reports the skip and the next playable card in wall order starts; if none exists, `该歌曲不可播放` appears and playback stops.
- `failure-notice-latency` From the page's `playback:state` `failed` event to `.wall-notice--visible` with matching text must be at most 300 ms.

## How to get to it (user POV)

- Start a playable queue, make a stream fail once, and watch the notice: the next card starts without another click and the notice stays on screen briefly.
- Make five consecutive tracks fail: after the fifth failure the playbar remains on that failed track with the play button, the sixth card does not start, and the notice asks you to check the account or network.
- Click a grey unplayable card: it is never fetched; the following playable card starts and the notice explains the skip.
- Press play, next or previous after the threshold stop to reset the failure streak and try again.

## Driving it with verify-aria

Preconditions:

- Run from the repository root with Node 22 or newer, installed `node_modules/`, and system Chrome or Edge. No account or vault data is needed; the scenario route-stubs one bound account, six playable tracks with colored data-URL covers, per-track 12 s WAV tones, and stream failures.
- Nothing may be listening on `127.0.0.1:5173` or `127.0.0.1:8787`. The ports are fixed in the harness; the script starts and stops its own dev tree and temp data directory.

- **Single skip and consecutive limit.** Run `node .agents/skills/verify-aria/scripts/verify.mjs app --scenario fail-notice`. It clicks a visible card in single-failure mode, waits for track 2 to fire `playing` with audio past 0.02 s and for the notice to match the clicked title, then verifies the notice remains visible after playback resumes and its failure-to-notice latency is at most 300 ms. It reloads, injects five consecutive failures and clicks a card: requests for the five failed ids must be unique, exactly one of the six tracks must remain unrequested, `playingCount` must be 0, audio must be paused at 0, the final state must be `failed` on the fifth failed id with the limit message, the limit notice must include `检查账号或网络`, and its latency must be at most 300 ms. It writes `artifacts/fail-notice.png` and prints `{ ok, scenario: "fail-notice", limitMs, single, consecutive, consoleErrors, evidence, evidenceExists }`.
- **Local unplayable skip regression.** Run `node .agents/skills/verify-aria/scripts/verify.mjs app --scenario click-to-sound`. Its grey-card phase requires zero requests for the unplayable id, one new request and a `playing` event for the following playable id, the skip notice and unpaused audio, followed by the 10-card click-to-sound loop. The stub tones last 12 seconds so auto-next during the 2.5 s notice wait cannot add unrelated requests.
- **Queue regression.** Run `node .agents/skills/verify-aria/scripts/verify.mjs app --scenario playbar`. Normal navigation, pause/resume, seek, volume, mute and auto-next must remain green under the new controller policy.
- **Unit proof.** Run `npx vitest run web/src/playback/failure.test.ts web/src/playback/controller.test.ts`. The first file proves the pure 5-failure state machine; the second proves one-shot handling, auto-skip ordering, no sixth request, counter reset, local unplayable skip and stale-attempt rejection.

## Gotchas

- The status after the fifth failure is `failed`, not `paused`, so the playbar's primary button offers a retry of the fifth track. The visible copy says `已暂停`; do not assert `playback:state.status === "paused"` there.
- The queue wraps for normal next/previous, but failure handling never wraps into a sixth attempt after the fifth failure. A one-track queue stops on failure one for the same reason.
- A `failed` event occurs before the React notice mutation is observed. Measure latency from that event timestamp to the MutationObserver receipt of `.wall-notice--visible`; do not compare Node `Date.now()` with page `performance.now()`.
- Stream 502 logs a browser resource error at the stubbed request URL. The scenario filters only `/stream` 502 noise and still fails on any other console or page error.
- A successful `playing` event resets the streak, so inject failures back-to-back from a freshly reloaded page when proving the limit.
