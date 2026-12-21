# QR login

The topbar account entry opens a bind modal where the user picks a platform, sees a QR code, and watches a six-state login flow: waiting for scan, scanned awaiting phone confirmation, success, expired, failed and cancelled. Confirming in the mobile QQ app replaces any existing QQ account in the vault, closes the modal automatically, and the topbar shows the avatar, nickname and membership badge. Credentials never leave the local machine and the modal always says so.

## Sub-features

- `qr-entry` the topbar shows an `账号` button when no account is bound, and the platform icon, avatar, nickname and `会员` or `普通` badge once one is bound; clicking it opens the `账号与登录` page, whose QQ button opens the dialog labeled `绑定音乐账号`.
- `qr-platform-pick` the modal lists `QQ 音乐` (or `重新绑定` when a QQ account exists) and a disabled `网易云音乐` marked `暂缓`.
- `qr-show` choosing QQ Music shows the QR image with `data-qr="visible"`, the countdown at `[data-countdown]`, the hint `请使用 QQ 音乐 App 扫码`, and the note `登录凭证仅保存在你的本机` within 2 seconds of the click.
- `qr-six-states` waiting, scanned (overlay `已扫码，请在手机上确认`), success, expired (`二维码已过期` plus `刷新二维码`), failed (`role="alert"` message plus `重试`) and cancelled (modal closed with no account change).
- `qr-success-autoclose` a confirmed scan closes the modal by itself, persists the account in the encrypted vault, and the topbar shows the platform icon, nickname, avatar and membership badge.
- `qr-expired-refresh` when the QR expires or the countdown reaches zero the modal offers `刷新二维码`; clicking it requests a new QR and polling resumes.
- `qr-network-retry` a network failure shows `网络异常，请检查网络后重试` and `重试`; clicking it restarts the flow for the same platform.
- `qr-no-side-effects` opening, expiring, cancelling or failing a bind writes nothing under `data/`; only a confirmed scan writes the vault.

## How to get to it (user POV)

- Open the app at `http://127.0.0.1:5173/`, wait for `#server-status` to read `本地服务已连接`, click the `账号` button in the topbar, then click `绑定 QQ 音乐` on the account page.
- Choose `QQ 音乐`, then scan the QR code with mobile QQ and confirm on the phone.
- Leave the QR untouched until the countdown ends, or use a scripted route stub, to see the expired state and `刷新二维码`.
- Drop the network before the poll completes to see the failure state and `重试`.
- Close the modal with the `关闭` button or `Escape` to cancel.
- Send `POST /api/login/qr` with `{"provider":"fake"}` and no `MFR_DEV_FAKE_LOGIN=1`; expect `404 {"error":"providerUnavailable"}` so a fake account can never replace a real one.

## Driving it with verify-musicflxrid

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`; Node 22 or newer, `node_modules/` installed, system Chrome or Edge available, and nothing listening on `127.0.0.1:5173` or `127.0.0.1:8787`.
- `verify.mjs app --scenario qr-show` and `qr-states.mjs` use a temp `MFR_DATA_DIR` and never touch repo `data/`.
- `qr-real.mjs` needs the operator, the mobile QQ app, and network access to QQ Music; it uses a temp `MFR_DATA_DIR` and opens the QR PNG from that temp directory.

- **QR show latency.** Run `node .agents/skills/verify-musicflxrid/scripts/verify.mjs app --scenario qr-show`. Exit code `0`; one JSON line with `"ok": true`, `scenario: "qr-show"`, `qrShowMs <= 2000`, `limitMs: 2000`, `credentialNoteVisible: true`, `countdownVisible: true`, `neteaseDisabled: true`, `modalClosed: true`, `dataUnchangedAfterCancel: true`, `vaultBinAbsent: true`, `evidence: "artifacts/qr-show.png"`, `evidenceExists: true`. The screenshot shows the open modal with the QR image covered by a `二维码已脱敏` mask, the countdown and the credential note, so no live login code is stored in the repo. The temp `MFR_DATA_DIR` snapshot taken before clicking `QQ 音乐` equals the snapshot after closing the modal and contains no `vault.bin`, which proves the real server login route writes nothing on show and cancel. The screenshot is copied into `artifacts/` only when every check passes.
- **Six states and auto-close with stubbed routes.** Run `node .agents/skills/verify-musicflxrid/scripts/qr-states.mjs`. Exit code `0`; one JSON line with `"ok": true`, `expiredShown: true`, `refreshRescan: true`, `scannedOverlayShown: true`, `successAutoClosed: true`, `topbarNickname: true`, `topbarPlatformIcon: true`, `topbarAccessibleName: true`, `focusInModal: true`, `networkFailedShown: true`, `retryShown: true`, `escapeClosed: true`, `focusRestored: true`, `countdownExpired: true`, `dataUnchanged: true`, `evidence: "artifacts/qr-states-success.png"`. The script intercepts `/api/login/qr` routes, so `dataUnchanged` only means its temp `MFR_DATA_DIR` (which holds just `vault/vault.key` created at boot) has the same file snapshot before and after; the real-server no-write proof is the `qr-show` run above. Repo `data/` is never written.
- **Real scan end to end (operator).** Run `node .agents/skills/verify-musicflxrid/scripts/qr-real.mjs`. The terminal prints `请用手机 QQ 扫描二维码: <temp path>` and opens that PNG in the default viewer; scan it in mobile QQ and confirm on the phone. The script waits up to 180 seconds for the modal to close. Exit code `0`; one JSON line with `"ok": true`, `qrShowMs <= 2000`, `loginSuccessMs` (open to login success, recorded for G3), `nicknameShown: true`, `avatarShown: true`, `vipShown: true`, `modalClosed: true`, `accountPersisted: true`, `vaultBinary: true`, `repoDataUnchanged: true`, `evidence: "artifacts/qr-real-success.png"`. The script deletes its temp data directory on exit.
- **Manual check.** Start `npm run dev`, click `账号`, click `绑定 QQ 音乐`, scan with mobile QQ, confirm. The modal closes by itself and the topbar shows the avatar, nickname and membership badge; `GET /api/accounts` lists one `qq` account and `data/vault/vault.bin` starts with `MFRV`.

## Gotchas

- `qr-show` and `qr-real` both need the QQ sidecar. The service warms it before it starts listening, so the health check only answers once the sidecar is ready and the 2 second limit is measured from clicking `QQ 音乐` to the QR image being loaded. If the sidecar fails to warm within 8 seconds the server still listens and the first QR request pays the cold start; a `qrShowMs` near the limit with a cold sidecar is that case.
- `qr-show` screenshots the QR covered by a `二维码已脱敏` mask, never the live code. A failed run does not overwrite `artifacts/qr-show.png`.
- `qr-real.mjs` opens the QR with the OS default viewer and waits for the scan. If the phone is slow or the QR expires, the modal shows `刷新二维码` but the script does not click it; rerun the script for a fresh code.
- The QR PNG lives in a temp directory and contains a live login code; the script removes that directory on exit. Do not copy the PNG into `artifacts/`.
- `qr-states.mjs` stubs `/api/login/qr` with Playwright route interception, so the server login route and vault never run there; its `dataUnchanged` field is only a snapshot check of the temp data directory. It proves the UI states, not the real sidecar; use `qr-show` for the real route on show and cancel, and `qr-real.mjs` or `npm run test:qq-real` for the live platform.
- `POST /api/login/qr` with `provider: "fake"` returns `404 providerUnavailable` unless the service was started with `MFR_DEV_FAKE_LOGIN=1`; only the gated `POST /api/dev/fake-login` and the vault check use the fake adapter.
- `qr-real.mjs` records `loginSuccessMs` from page open to modal close, which includes the time the operator takes to scan; it is not a product latency. Only `qrShowMs` is compared against the 2 second failure line.
- The bind flow replaces the existing account for the same platform; a second successful bind leaves exactly one `qq` account in `GET /api/accounts`.
- `data/` stays untouched by the scripted runs; if `data/` already holds a real account, the topbar entry shows that account instead of `账号`, and the modal shows `重新绑定` for QQ.
