# Wall HD covers

The album wall keeps ordinary-size cards responsive while showing sharper artwork in the foreground, upgrades legacy QQ 300 px cover URLs to 800 px on demand, and gives the clicked, enlarged focus card its own 800 px layer. Dragging and wheel input still park without enlargement; only a click enlarges a card.

## Sub-features

- `cover-size-upgrade` `GET /api/cover?size=l` rewrites QQ `T002R<w>x<h>M` paths to `T002R800x800M` and `size=s` rewrites them to 300 px. Non-QQ URLs and requests without `size` pass through unchanged, so existing library entries need no re-import. New QQ imports request 800 px covers directly.
- `dual-atlas` The wall draws a 128 px base atlas (16 × 16 slots, ±20 columns) plus a 256 px foreground atlas (13 × 5 = 65 slots, ±6 columns and five rows). The 65 foreground slots cover the complete visible detail window without LRU churn, and both atlases use linear filtering with mipmaps disabled.
- `hero-layer` The currently enlarged focus card uses a separate 800 px texture after it has been stable for about 100 ms and its focus weight exceeds 0.02. It reuses the decoded foreground image when available, keeps the unplayable grey/dim treatment, and renders below the focus outline.
- `interaction-budget` Base covers always load distance-first during rotation. New foreground HD batches pause while drag or magnetic roam is active and resume after rotation has been quiet for 100 ms; image decode happens asynchronously and atlas uploads stay throttled.
- `hero-cancellation` Changing focus, starting a roam, rebuilding tracks or disposing the wall cancels a pending hero request; a stale decode cannot overwrite the new focus card.
- `hd-probe` `window.__wallProbe` reports `detailCoverLoaded`, `detailCoverFailed`, `detailCoverQueue` and `heroCoverIndex` in addition to the existing base-cover fields.

## How to get to it (user POV)

- Open the live wall with the existing library. Legacy QQ 300 px covers appear first from the lightweight base atlas; foreground cards sharpen to 800 px sources once the wall is still.
- Drag left or right with the mouse, or use a horizontal trackpad or ordinary mouse wheel. The wall follows the gesture and magnetically parks on a column without enlarging any card; HD loading does not block the drag and resumes after the wall stops.
- Click a card. Only the clicked card enlarges, and after its transition the focus card displays its dedicated 800 px source while the focus outline stays visible above it.

## Driving it with verify-aria

Preconditions:

- Run from the repository root with Node 22 or newer, installed `node_modules/`, and system Chrome or Edge. Use free `MFR_WEB_PORT` / `MFR_SERVER_PORT` values; the scripts launch their own dev tree and temporary data directory.

- **Unit proof.** Run `npx vitest run web/src/wall/texture.test.ts web/src/wall/load-queue.test.ts server/src/http/cover.test.ts`. The tests lock the 128 px base tile, 256 px HD tile with 65 detail slots, forced small/large queue tiers, QQ 300→800 and 800→300 URL rewriting, and unchanged passthrough for non-QQ URLs.
- **HD cover and interaction proof.** Run `node .agents/skills/verify-aria/scripts/wall-hd.mjs`. With 100 tracks whose stored URLs are legacy `T002R300x300...`, it verifies both small and large proxy requests, 45 resident HD foreground covers, zero HD failures, a 30° mouse drag and wheel return to 0° without enlargement, click-only focus enlargement, `heroCoverIndex === focusIndex`, clean console, and writes `artifacts/wall-hd.png` and `artifacts/wall-hd-focus.png`. Latest run: drag `119` frames over `1021` ms = `116.56` FPS; focus index and hero index both `2`; `consoleErrors=[]`.
- **2000-card sweep.** Run `node .agents/skills/verify-aria/scripts/wall-sweep.mjs`. It sweeps 360° over 8000 ms with one rotation update per frame and requires at least 55 FPS. Latest run: `450` frames in 8000 ms = `55.82` FPS, `256` base covers loaded, `buildMs≈248`, `consoleErrors=[]`; evidence is `artifacts/wall-sweep.png`.
- **Loading interaction regression.** Run `node .agents/skills/verify-aria/scripts/cover-loading.mjs`. Latest run measured `141.19` FPS during loading, `143.99` FPS settled, input latency p50 `5.90` ms and p95 `6.54` ms against the 50 ms line, with all `/api/cover` guards returning 400 and `consoleErrors=[]`.
- **Roam and click animation regressions.** `node .agents/skills/verify-aria/scripts/wall-roam.mjs` proves drag/wheel/magnetic parking, click-only enlargement and lifecycle handling; latest run passed with `consoleErrors=[]` and sustained drag `133.61` FPS. `node .agents/skills/verify-aria/scripts/verify.mjs app --scenario focus-animation` proves the single click transition; latest run completed `20/20` switches at `136.4` FPS with `consoleErrors=[]`.

## Gotchas

- `heroCoverIndex` changes only after focus has settled past the 100 ms stability window and the 800 px image has decoded. Poll the probe instead of reading it on the first animation frame after clicking.
- During an active drag or magnetic settle, `detailCoverLoaded` may stay flat by design: the foreground HD queue pauses so input and rendering stay responsive. It resumes after 100 ms without rotation.
- The HD atlas holds 65 foreground cards. Rotating farther than that window is expected to evict and reload detail tiles; assert the current focus card is resident rather than expecting the whole 2000-card wall to stay HD in GPU memory.
- The base atlas deliberately continues loading during motion and can replace a far card with its 128 px tile first. Wait for the wall to stop before judging the foreground 800 px quality.
- Proxy URL rewriting applies only to QQ `T002R<w>x<h>M` paths. A non-QQ URL with `size=l` is forwarded unchanged, so its actual pixel dimensions depend on that upstream.
