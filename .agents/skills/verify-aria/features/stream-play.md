# Stream playback

On the live wall, clicking a playable card immediately moves the focus to it and starts audible playback of that track: the page asks the local service for a stream URL through `POST /api/tracks/:id/stream`, caches it until `expiresAt`, and plays it in a hidden `<audio data-mfr-audio>` element. Unplayable cards are drawn desaturated grey; clicking one never requests that card, shows `《歌名》无法播放，已跳到下一首`, and starts the next playable card in wall order (S45). If no playable card exists, it shows `该歌曲不可播放` and stops.

## Sub-features

- `stream-url` `POST /api/tracks/:id/stream` (body `{}` or `{ quality }`) returns `200` with exactly `{ url, expiresAt, quality }`. Repeating the request for the same track and quality before `expiresAt` returns the cached `url` and identical `expiresAt`; after expiry it fetches a fresh URL. Unplayable tracks return `422 { error: { kind: "unplayable", message: "该歌曲不可播放" } }`; unknown ids return `404 { error: "trackNotFound" }`. `createStreamUrlCache` is pure, keyed by track id plus quality, and caps at 256 entries with FIFO eviction.
- `click-to-focus` `pickInstance` in the wall pointer handler maps the clicked WebGL instance to a pose. Clicking a track card sets `focusIndex` to it immediately (the focused card enlarges and the label strip updates) before any network work.
- `audio-playback` `web/src/playback/audio.ts` drives one hidden `<audio data-mfr-audio>` element: `loading` state emits `playback:state` `{ status: "loading", trackId, message: null }`, the element gets `src = url` and `play()`, the media `playing` event emits `{ status: "playing", trackId, message: null }`, `ended` returns to `idle`, and media error or a failed stream maps to `{ status: "failed", trackId, message }` with Chinese messages (`该歌曲不可播放`, `请先绑定账号`, `网络异常，请检查连接`, `取流失败，请稍后重试`, `播放失败`, `无法播放该音频`). A new click supersedes an in-flight request via a token.
- `unplayable-card` The cover shader takes a per-instance `aGrey` attribute; tracks with `playable: false` are rendered luminance-desaturated at 55% dim. Clicking an unplayable card makes no stream request for that card, sends the skip notice through `.wall-notice` (`role="status"`, `aria-live="polite"`), and starts the next playable track; the focus and playbar follow that next track while the notice keeps its own 2500 ms timer.
- `click-to-sound-latency` Click-to-sound is measured page-side from a capture-phase canvas `pointerdown` to the media `playing` event. Ten distinct playable cards must each produce focus, one stream request for the clicked id, a `playing` event with state `playing`, and an `<audio>` with `currentTime > 0.02` and `paused === false`; p95 over the 10 samples must be at most 2000 ms (S03 baseline: about 154 ms for WAV, 95 ms for FLAC).

## How to get to it (user POV)

- Bind an account and import a playlist so the wall shows real track cards (or keep the app on `/` after the library has tracks). The unbound guide card is not a track and still opens the bind modal.
- Click a playable card on the wall. It becomes the enlarged focus card and sound starts; the info strip shows `歌名 - 歌手`. Each click stops the previous track and starts the newly clicked one.
- Click a greyed unplayable card. The failed card never requests a stream; a notice reports `《歌名》无法播放，已跳到下一首`, and the next playable card starts playing. With no other playable card, `该歌曲不可播放` is shown and playback stops.
- Arrow keys still move the focus and turn the wall; they do not start playback.

## Driving it with verify-aria

Preconditions:

- Run every command from the repo root `D:\Aria`; Node 22 or newer, `node_modules/` installed, system Chrome or Edge available, and nothing listening on `127.0.0.1:5173` or `127.0.0.1:8787`.
- The script starts its own dev with a temp `MFR_DATA_DIR` and `MFR_DEV_FAKE_LOGIN=1`, stops only the tree it started, and needs no real account or vault data.

- **Real stream route, cache, click-to-sound and unplayable auto-skip.** Run `node .agents/skills/verify-aria/scripts/verify.mjs app --scenario click-to-sound`. Exit code `0`; one JSON line with `"ok": true`. Phase A runs the real service bridge checks for stream 200/cache, 422 and 404. Phase B loads 12 route-stubbed tracks with index 2 marked unplayable and finite local WAV tones. Clicking the grey card records its pre-click grey canvas chroma, sends no request for it, shows `《点播测试 3》无法播放，已跳到下一首` with `role="status"`, `aria-live="polite"` and `.wall-notice--visible`, then requests and plays index 3 once; focus and the playbar follow the next track while the notice stays visible. After its 2.5 s dismissal the scenario clicks 10 distinct playable cards, requiring immediate focus, one stream request each, a new `playing` event, unpaused audio past 0.02 s, colored focus-card chroma and p95 click-to-sound within 2000 ms. It writes `artifacts/click-to-sound-unplayable.png` and `artifacts/click-to-sound.png`.
- **Unit proof.** Run `npm run test:unit`. `server/src/playback/url-cache.test.ts` proves cache hit, quality keying, expiry refetch and FIFO eviction; the stream route tests in `server/src/http/` prove 200/422/404 payloads and validation; `web/src/wall/data.test.ts` proves `playable` parsing; `web/src/api/stream.test.ts` and `web/src/playback/audio.test.ts` prove the client parsing, state guards and controller transitions with fake audio.
- **Teardown.** The script removes its temp data directory and stops dev; `doctor.mjs` then exits `1` with empty listeners.

## Gotchas

- `PLAN.md` names `probe app --scenario click-to-sound` for this slice, but the `probe` CLI does not exist in this repository. The scenario measures click-to-sound page-side in the real browser and the PLAN evidence records this deviation; do not cite a `probe` command as run.
- The unplayable card's stub cover is saturated pink (`#ff2d95`); sample its pixel before clicking, while it is still under the pointer, to prove shader desaturation. After the S45 auto-skip the wall focuses the following playable track.
- The focused card is scaled 1.8 and advanced 1.2, so its giant quad overlaps neighbours; labels overlapping the focus quad are hidden, and the 800 px-tall viewport hides the top row under the topbar. The scenario uses a 1280×1200 viewport and prefers click order `[4, 1, 3, 5, 7, 9, 6, 8, 10, 11]` with a fallback scan to reach 10 distinct playable cards.
- Labels are `pointer-events: none` and transformed with `matrix3d`; a click point must be computed by transforming label coordinates and confirmed with `elementFromPoint` returning the canvas. `.focusbar` also ignores pointer events.
- The first clicks include Chrome's audio output warm-up; measured click-to-sound still stayed under the 2000 ms line (latest p95 and max 204 ms). After a `playing` event, wait for `currentTime > 0.02` instead of a fixed sleep: the audio clock starts coarse and the first read can be `0`.
- `?fixture=2000` has no playback controller; clicking fixture cards only changes focus, sends no stream request and creates no audio element.
- The fake adapter returns `https://fake.invalid/stream/tr-1?quality=high` with `expiresAt` 300 s ahead; the Phase B stub replaces the stream route so the real audio is a locally generated data-URL WAV tone, never fetched from `fake.invalid`.
- S45 gives the notice its own 2500 ms lifetime; the following `loading`/`playing` state does not clear it. The script lets it dismiss before the 10-card timing loop so that proof starts clean.
