# Vault

The local service keeps signed-in accounts and their credentials in an encrypted vault under the data directory (`data/vault/` by default, overridable with `MFR_DATA_DIR`). Accounts bound through the env-gated dev fake login survive a service restart, `GET /api/accounts` lists them without ever returning credentials, a corrupt vault yields a clean HTTP 500 instead of a crash, and startup logs report vault load time without any secret plaintext.

## Sub-features

- `vault-encrypted-file` `data/vault/vault.key` holds 32 random bytes and `data/vault/vault.bin` holds an AES-256-GCM envelope starting with `MFRV`; neither file contains credential, login QR key or nickname plaintext.
- `vault-restart-accounts` an account saved in one service run is listed by `GET /api/accounts` after a restart against the same data directory.
- `vault-corrupt-500` a corrupt, truncated, wrong-magic or wrong-version `vault.bin`, a missing `vault.key` beside an existing `vault.bin`, or a wrong-length key logs `[vault] failed to load: <code>: <message>` to stderr and makes `GET /api/accounts` return HTTP 500 `{"error":"vaultUnavailable","message":...}` while `/api/health` and the listener stay up.
- `vault-dev-fake-login` `POST /api/dev/fake-login` exists only when the service starts with `MFR_DEV_FAKE_LOGIN=1`; it returns 200 `{ account }` with a bound `qq` account and stores it in the vault, otherwise the route is absent (404).
- `vault-log-no-plaintext` startup and captured request logs contain no credential, QR key or account nickname plaintext.
- `vault-load-timing` startup prints `[vault] loaded in <N> ms (<count> accounts)` on stdout with one decimal place.

## How to get to it (user POV)

- Start the service with `npm run dev` or `npm run dev:server`; the vault directory is `data/vault/` under the repo unless `MFR_DATA_DIR` points elsewhere.
- Request `GET http://127.0.0.1:8787/api/accounts` directly or through the Vite proxy at `http://127.0.0.1:5173/api/accounts` to see stored accounts.
- Start the service with `MFR_DEV_FAKE_LOGIN=1` and send `POST http://127.0.0.1:8787/api/dev/fake-login` to bind a fake QQ account for local development.
- Run `node .agents/skills/verify-musicflxrid/scripts/vault-check.mjs` for the scripted end-to-end vault proof on its own temp data directory.

## Driving it with verify-musicflxrid

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`; Node 22 or newer and `node_modules/` installed.
- Port `127.0.0.1:8797` is free. The script starts its own service instance there with a temp `MFR_DATA_DIR` and never reads or writes the repo `data/` directory.

- **Scripted vault proof.** Run `node .agents/skills/verify-musicflxrid/scripts/vault-check.mjs`. Exit code `0`; one JSON line with `"ok": true`, `port: 8797`, positive `firstLoadMs` and `secondLoadMs`, `accountId: "qq:10001"`, `accountsAfterRestart` containing `"qq:10001"`, `vaultFiles` listing `vault.bin` (starts with `MFRV`) and `vault.key` (32 bytes) both with `binary: true`, `ciphertextLeaksPlaintext: false`, `logLeaksPlaintext: false`, and `devRouteDisabledAfterRestart: true`. On failure it prints `{ ok: false, error }` and exits `1`.
- **Fresh start timing line.** Start `npm run dev:server` with the repo data dir; stdout includes `[vault] loaded in <N> ms (0 accounts)` and `curl -s http://127.0.0.1:8787/api/accounts` returns `{"accounts":[]}`.
- **Dev fake login.** Restart the service with `MFR_DEV_FAKE_LOGIN=1` (for example `MFR_DEV_FAKE_LOGIN=1 npm run dev:server`). `curl -s -X POST http://127.0.0.1:8787/api/dev/fake-login` returns 200 with an account whose `provider` is `qq`, `data/vault/vault.bin` and `data/vault/vault.key` exist, and `GET /api/accounts` lists the account without any credential field. Restarting without the variable makes the same POST return 404 while `/api/accounts` still lists the account.
- **Corrupt vault stays up.** With the service stopped, overwrite one byte in the middle of `data/vault/vault.bin`. On the next start stderr logs `[vault] failed to load: corrupt: vault data is corrupt`, `curl -s -i http://127.0.0.1:8787/api/accounts` returns HTTP 500 with `{"error":"vaultUnavailable","message":"vault data is corrupt"}`, and `curl -s http://127.0.0.1:8787/api/health` still returns 200.
- **Proof and teardown.** Keep the `vault-check.mjs` JSON line, confirm no listener remains on 8797 afterwards (`netstat -ano | grep ":8797 "` prints nothing), and run `node .agents/skills/verify-musicflxrid/scripts/doctor.mjs` to confirm the usual 5173 and 8787 ports were untouched.

## Gotchas

- `vault-check.mjs` uses port 8797, not 8787; `doctor.mjs` checks 8787 and will not catch a stale listener on 8797. Check port 8797 with `netstat -ano | grep ":8797 "` and stop only the pid you started.
- `MFR_DEV_FAKE_LOGIN` must be exactly `1`. Any other value or an unset variable removes the `/api/dev/fake-login` route and returns 404.
- A corrupt vault does not crash the service and does not fail `/api/health`; only `/api/accounts` answers 500 with `vaultUnavailable`. Do not treat a healthy service as proof the vault loaded.
- A missing `vault.key` beside an existing `vault.bin` fails with `keyMissing`, and a key whose length is not 32 bytes fails with `keyCorrupt`. Do not delete `vault.key` while keeping `vault.bin` and expect accounts back.
- The restart proof must reuse the same temp data directory and drop `MFR_DEV_FAKE_LOGIN`; changing either invalidates the account-survival and 404 checks.
- `vault.bin` is a binary envelope, not JSON. Read it as bytes; never pipe it through a text/JSON viewer when checking for plaintext.
- Never point manual probes at the repo `data/` directory when testing corruption or fake login; use `MFR_DATA_DIR` with a throwaway directory and delete it afterwards.
