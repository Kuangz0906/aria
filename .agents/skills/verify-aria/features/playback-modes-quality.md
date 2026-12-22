# Playback modes, quality, prefetch and URL refresh

The playbar now exposes three playback modes and a manual quality selector. List loop wraps at both ends, single loop repeats on natural end, and shuffle chooses another track without immediate repetition. A manual quality that the platform cannot supply falls back to the highest lower quality and shows one downgrade notice for that selection.

## Sub-features

- `playback-modes`: `web/src/playback/mode.ts` owns the pure next/previous index rules. `controller.cycleMode()` cycles `list → one → shuffle → list`; `button.playbar__mode[data-mode]` exposes the current mode and its accessible label.
- `quality-downgrade`: `select.playbar__quality` sends the selected quality through `POST /api/tracks/:id/stream`. The service tries lower qualities only after an `unplayable` refusal, caches the fallback under the requested quality, and returns the actual `quality`. The controller puts the first downgrade for a selection in `playback:state.message`; `App.tsx` de-duplicates repeated snapshots.
- `url-cache-prefetch`: `web/src/playback/url-cache.ts` stores only returned URLs, expiry and fetch time in memory. In the final five seconds of a track the controller prefetches the automatic next track's URL, using the same planned index that `ended` will use so shuffle stays consistent.
- `url-refresh`: the controller schedules a refresh before `expiresAt`, swaps in the new URL while preserving position and play/pause state, and retries briefly before expiry if the refresh fails. A media `error` also forces a refetch before surfacing a failed state.

## How to get to it (user POV)

- Start a playable track, then click the playbar mode button to cycle list loop, single loop and shuffle. Let a track finish and observe the queue behavior.
- Use the quality selector to request lossless or hires. If the platform supplies a lower quality, a temporary wall notice reports the downgrade once.
- Seek into the final five seconds and let the track end. The next address is already requested and playback continues without another network fetch at the end.
- Keep a short-lived URL playing past its expiry. The audio source changes to a refreshed URL without resetting position or pausing.

## Driving it with verify-aria

Run from the repository root with ports 5173 and 8787 free:

```powershell
node .agents/skills/verify-aria/scripts/verify.mjs app --scenario modes-quality
```

The scenario starts its own dev tree with a temporary data directory and fake login, reloads with four playable 8-second WAV tracks, and stubs both `/api/library` and `/api/tracks/*/stream`. It drives the real playbar:

1. The first track receives a 1.5-second URL. The script waits for the second stream request and checks that the audio source changed, remained unpaused and advanced.
2. It seeks to 66% so the final-five-second threshold fires, confirms the next track was requested before `ended`, then seeks to 97.5% and records `ended → playing`.
3. It cycles to single loop, lets the track end and verifies the same track replays with no new stream request.
4. It cycles to shuffle, lets the track end and verifies focus and title move to another track.
5. It selects `lossless`, confirms the request used `lossless` while the stub returned `high`, verifies one downgrade notice, then advances to another track and confirms the prompt is not repeated.

Latest result (2026-12-22): `ok: true`, expiry requests 2, `srcChanged: true`, `stayedPlaying: true`, `advanced: true`; prefetch before end 1 and after end 1, gap 166ms against 1000ms; single-loop replay with requests unchanged; shuffle moved `qq:mq-2 → qq:mq-1` and focus to index 1; one downgrade notice, position preserved, no repeat on the next track, console errors 0. Evidence: `artifacts/modes-quality.png`.

## Gotchas

- The queue is rotated around the clicked track. From original track index 1, the playable queue order is `1, 2, 3, 0`, so deterministic shuffle with `Math.random = 0` selects original index 1 again after advancing.
- The three modes do not add fields to `PlaybackState`; read them through `controller.mode()` and `controller.quality()`. The playbar keeps local state only to render its controls.
- `playbar` and `click-to-sound` now allow cached URLs, so revisiting a track may emit zero stream requests. Assert the audible result, focus sync and at most the required prefetch requests rather than requiring one request per click.
