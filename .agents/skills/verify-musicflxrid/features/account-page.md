# Account page

The topbar no longer carries the `MusicFlxRid` text. The account entry on the right opens a standalone dark surface for binding a music account and reading the four-step usage guide. The QR bind dialog sits above that surface; after a successful login the account page closes itself and the playlist drawer appears.

## Sub-features

- `account-entry` the topbar shows `账号` before binding and the platform icon, avatar, nickname and `会员`/`普通` badge after binding; clicking it opens the account page, not the bind dialog.
- `account-status` the `当前账号` section shows `尚未绑定账号` or the bound account with platform and membership state.
- `account-login` the `登录平台` section has `绑定 QQ 音乐` (or `重新绑定 QQ 音乐`) and a disabled `网易云音乐` with `暂缓`; the QQ button opens the existing bind dialog.
- `account-guide` the `使用说明` section lists four steps: bind once, check playlists, import, then pick from the wall; the footer repeats that credentials stay on the local machine.
- `account-lifecycle` Escape closes the bind dialog first and leaves the account page open; closing the page returns focus to the topbar entry; a successful login closes the page automatically.

## How to get to it (user POV)

- Open `http://127.0.0.1:5173/` and click the `账号` entry at the top right.
- Read the account state and the usage guide, then click `绑定 QQ 音乐` to scan.
- Close the page with the × button or Escape when the bind dialog is not open.

## Driving it with verify-musicflxrid

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`; Node 22 or newer, `node_modules/` installed, system Chrome or Edge available, and nothing listening on `127.0.0.1:5173` or `127.0.0.1:8787`.
- `account-page.mjs` starts dev with a temp `MFR_DATA_DIR` and `MFR_DEV_FAKE_LOGIN=1`, so the fake QR confirms itself without an operator.

- **Full account page flow.** Run `node .agents/skills/verify-musicflxrid/scripts/account-page.mjs`. Exit code `0`; one JSON line with `brandAbsent: true`, `pageShown: true`, `steps: 4`, `bindOpened: true`, `escapeKeptPage: true`, `pageClosed: true`, `focusRestored: true`, `successAutoClosed: true`, `drawerOpened: true`, `consoleErrors: []`, and `artifacts/account-page.png`. The screenshot shows the page with `账号与登录`, `当前账号`, `登录平台`, four numbered guide steps and the local-credential note. The measured run passed every field.
- **QR flows after the redesign.** The scripts `verify.mjs app --scenario qr-show`, `qr-states.mjs`, `qr-real.mjs` and `playlist-real.mjs` now click `button.account-entry` and then `button.account-login-qq` before reaching `button.bind-platform`. Their existing assertions are unchanged.
- **Teardown.** The script removes its temp data directory and stops dev. `node .agents/skills/verify-musicflxrid/scripts/doctor.mjs` then exits `1` with empty `listeners`.

## Gotchas

- The bind dialog is a separate layer above the account page. Its Escape handler runs first, so one Escape closes only the dialog; a second Escape closes the account page.
- The fake adapter's avatar and cover URLs use `fake.invalid` and produce DNS console errors. The script filters those and the favicon 404, and still fails on any other console error.
- On success the account page closes on the same login phase transition that opens the playlist drawer, so the drawer is visible as soon as the bind dialog finishes its success pause.
- The brand text was removed from the app shell and from the boot proof expectations; do not reintroduce it in scripts or docs.
