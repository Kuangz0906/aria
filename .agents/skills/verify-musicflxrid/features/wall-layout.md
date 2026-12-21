# Wall layout

With `?fixture=2000` the app fills the viewport with a closed cylindrical wall of 2000 placeholder cards. Five rows of square cards wrap all the way around the observer, each card carries a platform-coloured tile and a music-note glyph, and arrow-key focus navigation rotates the wall through 360 degrees without exposing an edge or a background hole. The bottom-left rotation slider was removed at operator request on 2026-12-21.

## Sub-features

- `wall-math` the layout is a pure function: five rows, `columns = ceil(tracks / rows)`, radius from the total circumference, uniform angular step, inward-facing cards, and decorative filler slots when tracks do not fill the last column. Unit tests cover column count, chord spacing, ring closure, inward normals and row spacing.
- `wall-instancing` one `InstancedMesh` draws all 2000 cards, followed by an instanced layer for the note glyph. Each card uses a low-saturation platform hue and a deterministic id hash; cards tile edge to edge with zero gap and zero row gap so the ring reads as one seamless surface. The white card border, top-right accent bar, bottom title strip and its gradient were removed in S31 so covers read clean.
- `wall-view` the camera sits just inside the front of the ring so the wall fills the screen; exponential fog, a slight camera tilt and a radial vignette create the dark receding mood of the reference image. `ArrowLeft`/`ArrowRight` move the focus and turn the wall; there is no visible rotation slider, and `window.__wallProbe.setAngle(degrees)` drives it from a script.
- `wall-ripple` pressing a card sends a decaying ripple through the card vertices around the hit point; `window.__wallProbe.rippleTime` resets to 0 on a hit and grows with the render loop. The amplitude is 12% of a card and fades over roughly 1.5 seconds.
- `wall-fixture` `web/src/wall/__fixtures__/tracks.ts` supplies a fixed, deterministic 2000-track sample with both platform colours.
- `wall-probe` `window.__wallProbe` reports `buildMs`, `cardCount` and the current `angle`; `?probe=1` adds the shared frame-rate readout at `#probe-output`.

## How to get to it (user POV)

- Open `http://127.0.0.1:5173/?fixture=2000`. The wall fills the screen with no topbar; the topbar still appears on the normal app view and all account and playlist paths.
- Press `←` or `→` to move focus card by card around the ring (or call `window.__wallProbe.setAngle(degrees)` from the console).
- Add `&probe=1` to see the frame-rate overlay used by the measured run.

## Driving it with verify-musicflxrid

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`; Node 22 or newer, `node_modules/` installed, system Chrome or Edge available, and nothing listening on `127.0.0.1:5173` or `127.0.0.1:8787`.
- The script starts its own dev with a temp `MFR_DATA_DIR`, needs no login or vault data, and stops only the tree it started.

- **Build, frame rate and 360 degrees.** Run `node .agents/skills/verify-musicflxrid/scripts/wall-layout.mjs`. Exit code `0`; one JSON line with `"ok": true`, `buildMs <= 500`, `cardCount: 2000`, `fps >= 55`, `coverage` values at 0/90/180/270 degrees all `>= 0.12`, `angleViaProbe: 45`, `sliderAbsent: true`, `rippleTime < 0.5` after a click, `consoleErrors: []` and four `evidence` paths. The script samples 320×200 pixels drawn from the WebGL canvas and counts pixels brighter than the background; roughly 0.95 coverage means the wall fills the viewport at every sampled angle. Screenshots `artifacts/wall-0.png`, `wall-90.png`, `wall-180.png` and `wall-270.png` show the same full wall with different cards in front, song titles and the edge vignette. The measured run printed `buildMs: 87.8`, `fps: 143.98`, coverage `0.955` at all four angles and `rippleTime: 0.097` after the click.
- **Unit proof.** Run `npm run test:unit`. `web/src/wall/layout.test.ts` proves the pure layout math with seven cases, including 2000 tracks giving 400 columns and a closed ring.
- **Teardown.** The script removes its temp data directory and stops dev. `node .agents/skills/verify-musicflxrid/scripts/doctor.mjs` then exits `1` with empty `listeners`.

## Gotchas

- S05 never landed, so the PLAN's "baseline is S05" has no measured reference. The S30 numbers are the first wall frame-rate numbers in this repo; later wall slices should compare against them and say so.
- The coverage number proves the viewport is filled with non-background pixels, not that the right cards are visible. Check the four screenshots as well.
- At 144 Hz the probe keeps 300 frames, about 2.1 seconds; the script waits 3 seconds before reading the report.
- The fixture path is a dev hook in `web/src/App.tsx` and is outside S30's original "only change" list. Later slices that mount the wall for real data should replace it.
- The probe overlay is part of the screenshots because `?probe=1` is used for the frame-rate read; the wall itself is unchanged by it.
- Since S33 the fixture screenshots show loaded SVG covers, projected labels and the focused card on top of the ring; the coverage number still proves only that non-background pixels fill the viewport. Latest run: `buildMs: 148.3`, `fps: 142.09`, `rippleTime: 0.1225`, `sliderAbsent: true`, `angleViaProbe: 45`, coverage `1` at all four angles.
- The bottom-left rotation slider was removed at operator request on 2026-12-21; scripts use `window.__wallProbe.setAngle` and arrow keys, and `wall-layout.mjs` asserts `sliderAbsent: true`.
