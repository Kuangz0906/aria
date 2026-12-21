# Cover loading

With `?fixture=2000` the wall now shows real cover art on its cards, with no topbar across the top. Each card starts as a platform-coloured placeholder with a note glyph; a cover that arrives fades in over 300 ms, and a cover that fails leaves the placeholder in place. The top-right accent bar and the bottom title strip were removed so the cover reads clean. Loads are queued by distance from the centre of the view, so the cards in front load first and the ring fills in as it turns. A local, no-cache passthrough route fetches remote cover bytes for the browser.

## Sub-features

- `cover-queue` `web/src/wall/load-queue.ts` is a pure function. It skips filler, loaded, failed and empty-URL cards, folds each card's angle into `[−π, π)`, sorts by angular distance from the view centre (index breaks ties), caps the batch and marks near cards `large` and far cards `small`. Unit tests cover ordering, wrap-around, filters, limit and tiers.
- `cover-atlas` `web/src/wall/texture.ts` owns one 16×16 canvas atlas of 128-pixel tiles and hands each card UV offsets, a UV scale and an opacity slot. Tiles are reused least-recently-first; `assign` returns the evicted card index, releases its zero UV scale/opacity so the placeholder shows through, and only marks the atlas dirty; `flush` sets `needsUpdate` so the render loop controls GPU uploads. The scene removes evicted cards from its loaded set so they become loadable again when their column returns.
- `cover-fade` a per-instance opacity attribute drives a 300 ms fade in the cover shader. `data:` URLs load directly; remote URLs go through `/api/cover?url=&size=s|l`. Evicted cards are skipped by the fade loop (their UV scale is zero), so they stay at the dark base with the note glyph instead of sampling a single atlas texel.
- `cover-pump` `web/src/wall/scene.ts` runs the queue at most two images at a time, caps each request batch to cards within ±20 columns of the view angle, re-pumps after a rotation beyond six degrees and after `setAngle`, advances the fade every frame, and flushes the atlas at most once every 300 ms. The two-image cap keeps loading frame rate up while the per-view window keeps the resident set (at most 41 columns × 5 rows = 205 cards) inside the 256-slot atlas, so the visible wall stays covered instead of the first-loaded fronts being evicted last. Without that throttle, re-uploading the 2048² atlas on every image dropped the loading-time frame rate to 14 FPS. `window.__wallProbe` adds `coverLoaded` (resident tiles, capped at 256), `coverFailed`, `placeholderCount` and `coverQueue`.
- `cover-view-angle` `viewAngleFromRotation` in `load-queue.ts` encodes the coordinate convention: with the camera fixed at angle 0, a card authored at α lands at α − θ after the wall rotates by θ, so the centred card is α = θ. A unit test locks the sign against regression.
- `cover-fixture` `web/src/wall/__fixtures__/tracks.ts` gives every sample a self-contained SVG data-URL cover and makes every seventeenth card point at a dead loopback URL to exercise the failed state.
- `cover-route` `GET /api/cover?url=<encoded>&size=s|l` is a no-cache (`Cache-Control: no-store`) passthrough. It accepts only http/https and rejects loopback, private, link-local and unspecified addresses as an SSRF guard. Upstream failures return 502.

## How to get to it (user POV)

- Open `http://127.0.0.1:5173/?fixture=2000`. Placeholders are visible first, then covers appear on the front cards.
- Press `←` or `→` to move around the ring. Newly centred cards load their covers while the ones behind keep theirs. The bottom-left rotation slider was removed at operator request on 2026-12-21.
- Look for cards that stay as a coloured placeholder with a note glyph; those are the failed and not-yet-loaded cards.

## Driving it with verify-musicflxrid

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`; Node 22 or newer, `node_modules/` installed, system Chrome or Edge available, and nothing listening on `127.0.0.1:5173` or `127.0.0.1:8787`.
- The script starts its own dev with a temp `MFR_DATA_DIR`, needs no login or vault data, and stops only the tree it started.

- **Three states, frame rate and input latency.** Run `node .agents/skills/verify-musicflxrid/scripts/cover-loading.mjs`. Exit code `0`; one JSON line with `"ok": true`, `cardCount: 2000`, `coverLoaded > 0`, `coverFailed > 0`, `placeholderCount > 0`, `fps >= 55`, `inputP50Ms < 50`, `inputP95Ms < 50`, `coverApi` statuses `400/400/400/400` for missing URL, loopback, non-http and `data:` through the proxy, `consoleErrors: []`, and `artifacts/cover-loading.png`. The script rotates the wall through 40° and 95° to force more batches, then sends five real `ArrowRight` key presses for the input-latency samples before reading the shared frame report; `settledFps` is a second read after the queue drains. Latest run on the bounded-window pump: `coverLoaded: 256`, `coverFailed: 37`, `placeholderCount: 1744`, `coverQueue: 0`, loading `fps: 143.53`, `settledFps: 144.00`, input p50/p95 `5.4 / 6.58ms`. Earlier unbounded S31 runs reported loading `fps` 86.6, 83.6 and 72.2 and `settledFps` 97.3, 71.6 and 144.0. The screenshot is taken at angle 0° with the visible window covered; failed and not-yet-loaded states are proven by the counts, not by visible placeholders in that frame.
- **Route unit proof.** Run `npm run test:unit`. `server/src/http/cover.test.ts` stubs `fetch` to prove a successful passthrough carries `Cache-Control: no-store` and the upstream content type, and that 400 and 502 bodies are shaped. `web/src/wall/load-queue.test.ts` proves the pure queue.
- **Teardown.** The script removes its temp data directory and stops dev; `doctor.mjs` then exits `1` with empty listeners.

## Gotchas

- The fixture covers are `data:` URLs, so they do not traverse `/api/cover`. The route is proven separately through its guard statuses in the script and the passthrough case in the unit test.
- A `data:` URL passed to `/api/cover` is rejected with 400 because the route only accepts http/https; that is the intended `scheme` check, not a failed passthrough.
- The failed fixture URL is a dead loopback port. Browser console noise naming `broken-cover` is expected and filtered; any other console error fails the run.
- `coverFailed > 0` is the proof that the failed state is reachable; a failed card keeps the same visual placeholder as a not-yet-loaded card, so the screenshot alone cannot distinguish them.
- The 300 ms fade and LRU tile reuse mean a card that leaves the ±20-column loading window may lose its tile and show a placeholder again when it returns, then reload when its column is back in the window. `placeholderCount` counts every non-resident card (including cards outside the window and failed covers), so it stays large even when the visible wall is fully covered; `coverLoaded` is the resident tile count, capped at the 256 atlas slots.
- Frame-rate and input numbers are measured through `?probe=1` over the last 300 rAF frames; the baseline is S30's pure-placeholder wall, whose first measured run was `buildMs: 87.8`, `fps: 143.98`.
- The texture upload is throttled to 300 ms. At 150 ms the loading frame rate swung down to 47.9 FPS in one run; 300 ms held 72–87 across three runs. The 2048² atlas is the limiter, not the cover shader.
- The SSRF guard blocks the common IPv4 private ranges, loopback and `localhost`. It does not yet decode integer or octal IP literals (for example `http://2130706433/`) or IPv6 unique-local `fc00::/7`; treat those as a known gap for a hardening pass, not a covered path.
