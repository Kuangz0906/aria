# Focus card

With `?fixture=2000` one card in the centre of the wall is the focus: it is enlarged, pushed toward the observer and given a soft highlight outline, with a `歌名 - 歌手` strip and a progress bar below it. Every other card dims as its angular distance from the focus grows, from full brightness at the focus down to 40% at the edge. Arrow keys move the focus to the next or previous card and turn the wall so the chosen card sits in the centre.

## Sub-features

- `focus-math` `web/src/wall/focus.ts` is pure: `brightnessForDistance` maps angular distance to brightness linearly from 100% at zero to 40% at `fadeDistance` (π/3 by default) and clamps beyond it; `FOCUS_SCALE` is 1.8 and `FOCUS_ADVANCE` is the toward-observer offset. Unit tests cover zero, midpoint, boundary, beyond, negative input and a custom config.
- `focus-brightness` brightness is computed in the shader from a per-instance angle and a `uFocusAngle` uniform, shared by the card body and the cover layer. The uniform holds the focus card's wall-local angle, so the dimming stays attached to that card as the wall turns. `cards.ts` overrides the pure function's π/3 default with `angularStep * 6`, about six columns on the 2000-track wall, because π/3 spans ~67 columns and the visible flanks would barely dim. The GLSL and JS formulas are kept identical.
- `focus-transform` `cards.ts` rescales and advances only the outgoing and incoming focus cards, leaving the other instances untouched. The highlight outline is a separate mesh that follows the focused card.
- `focus-control` `scene.ts` owns `focusIndex`, defaults it to the card nearest the view centre, and moves it on `ArrowLeft`/`ArrowRight`, turning the wall so the new focus is centred. Programmatic `setAngle` re-focuses the nearest card without snapping the wall back to its exact angle, so the enlarged card, the WebGL outline, the info strip and the dimming always agree. `window.__wallProbe` adds `focusIndex`, `setFocus(index)`, `focusTitle`, `focusArtist`, `focusAngle` and `focusOutlined`.
- `focusbar` `web/src/ui/focusbar/**` is a DOM overlay showing `歌名 - 歌手` and a progress bar (`role="progressbar"`, `aria-label="播放进度"`). The bar is a thin 2px white glass strip inside the already-blurred focusbar panel: translucent white gradient track with an inset top highlight, and a semi-transparent-to-white gradient fill with a soft glow. With no playback engine yet (S40), the bar is a static decoration.

## How to get to it (user POV)

- Open `http://127.0.0.1:5173/?fixture=2000`. The centred card is enlarged and outlined; the cards to both sides fade toward dark.
- Press `←` or `→`. The focus moves to the adjacent card, the wall turns to centre it, and the info strip updates. The bottom-left rotation slider was removed at operator request on 2026-12-21.

## Driving it with verify-musicflxrid

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`; Node 22 or newer, `node_modules/` installed, system Chrome or Edge available, and nothing listening on `127.0.0.1:5173` or `127.0.0.1:8787`.
- The script starts its own dev with a temp `MFR_DATA_DIR`, needs no login or vault data, and stops only the tree it started.

- **Focus transform, info strip, dimming and frame rate.** Run `node .agents/skills/verify-musicflxrid/scripts/focus-card.mjs`. Exit code `0`; one JSON line with `"ok": true` and fields for the focus index, the focus title and artist, the WebGL outline flag, `angleFocusMoved`/`angleFocusAligned`, the brightness sampling, the frame rate against 55, and `artifacts/focus-card.png`. The script reads `window.__wallProbe`, switches focus through several indices, reads the rendered `.focusbar__title` text and the progressbar role, checks `progressWhiteGlass: true` (height <= 2.5px, white fill, translucent white track, blurred focusbar panel), calls `setAngle(45)` and checks the focus angle is within 0.02 rad of it, samples the canvas around the focus versus the flank for the dimming, and writes a screenshot with the enlarged centred card.
- **Unit proof.** Run `npm run test:unit`. `web/src/wall/focus.test.ts` proves the pure brightness function.
- **Teardown.** The script removes its temp data directory and stops dev; `doctor.mjs` then exits `1` with empty listeners.

## Gotchas

- The progress bar is decorative until S40 wires playback; do not read it as a real seek position. At operator request on 2026-12-21 it was restyled from a 3px green bar to a thin 2px white translucent glass strip (`.focusbar__progress` and `.focusbar__progress-fill`).
- Once the wall has tracks and the playlist drawer is open there are two `[role="progressbar"]` elements: `.focusbar__progress` (`播放进度`) and `.import-progress__bar` (`导入进度`). Scripts must target the class, not the bare role.
- After the S33 bounded cover window, the focused card shows its real fixture cover instead of an evicted placeholder, so the centre/flank dimming read is stronger and stable: latest run read centre `117.05`, flank `48.97`, `fps: 134.17`.
- The fixture covers are numbered SVG colour blocks, so the enlarged focus card shows its index as the stand-in for album art.
- Brightness is a shader uniform updated when focus changes; the screenshot is the proof of dimming, not an instance-colour readback.
- The S31 wall styling (no topbar, no card border, no title strip, zero gap, covers flush to the card) is intentional and stays; the WebGL outline around the focused card is the only new edge in S32.
- `.focusbar__accent` is a decorative hairline on the info strip. It is not the card outline. The card outline is a WebGL mesh, exposed as `focusOutlined` on the probe.
- The baseline is S31's measured wall frame rates; sweep numbers should be read against that, not against a missing S05 baseline.
