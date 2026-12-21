# Library import

The local service imports selected playlists from bound accounts into a local JSON library. Import runs as one background job at a time, reports progress per playlist, dedupes tracks by provider track id, keeps per-playlist order, flags unplayable tracks, and stores no credentials. `GET /api/library` returns the stored playlists and tracks, and removing a playlist deletes only the tracks that belong to no other playlist.

## Sub-features

- `library-playlists` `GET /api/playlists` lists playlists from every bound account with `id`, `name`, `coverUrl`, `trackCount`; no bound account returns `{"playlists":[]}`.
- `library-import-start` `POST /api/library/import` with `{"playlistIds":["qq:..."]}` answers `202 {"jobId"}`; an invalid body or malformed id answers `400 {"error":"invalidRequest"}`; an unbound provider answers `401 {"error":{"kind":"notLoggedIn",...}}`; a second start while one job runs answers `409 {"error":"importInProgress","jobId":...}`; a bound provider without an adapter answers `404 {"error":"providerUnavailable"}`.
- `library-import-progress` `GET /api/library/import/:jobId` returns `{ jobId, status, totalPlaylists, donePlaylists, importedTracks, errors, startedAt, finishedAt }`; unknown job answers `404 {"error":"jobNotFound"}`. A playlist failure is recorded in `errors` and the job continues; the job is `failed` only when every playlist failed.
- `library-content` `GET /api/library` returns `{ playlists, tracks, updatedAt }`; tracks are deduped by `track.id` (provider prefix plus remote id), same-name tracks from different providers stay distinct, each track carries `playlistIds` and `playlistOrders`, and unplayable tracks keep `playable: false`.
- `library-remove` `DELETE /api/library/playlists/:playlistId` returns `200 { removedTracks, library }`; tracks shared with another playlist stay with updated membership, exclusive tracks are deleted; unknown playlist answers `404 {"error":"playlistNotFound"}`.
- `library-storage` the library lives in `<MFR_DATA_DIR>/library/library.json` as `{ version: 1, updatedAt, playlists, tracks }`, written through a temp file and rename with serialized commits; the file and logs contain no credential text; a corrupt file is never overwritten and every library route answers `500 {"error":"libraryUnavailable"}`.
- `library-dev-fake` with `MFR_DEV_FAKE_LOGIN=1` the service registers one fake adapter for both `fake` and `qq`, so dev fake login, playlist listing and import work offline without the QQ sidecar.

## How to get to it (user POV)

- Start the service with `npm run dev:server` and call `GET http://127.0.0.1:8787/api/playlists` after binding an account.
- `POST /api/library/import` with `{"playlistIds":["qq:..."]}` to start an import; poll `GET /api/library/import/<jobId>` until `status` is `done` or `failed`.
- `GET /api/library` to read the imported playlists and tracks.
- `DELETE /api/library/playlists/<playlistId>` to remove a playlist from the library.
- Run `node .agents/skills/verify-musicflxrid/scripts/library-check.mjs` for the scripted fake-adapter proof.
- Run `npx tsx .agents/skills/verify-musicflxrid/scripts/library-real.mts` for the real-account import proof using the M0 credential.

## Driving it with verify-musicflxrid

Preconditions:

- Run every command from the repo root `D:\MusicFlxRid`; Node 22 or newer and `node_modules/` installed.
- `library-check.mjs` uses port `8799` and a temp `MFR_DATA_DIR`; `library-real.mts` uses port `8796` and a temp `MFR_DATA_DIR`. Both ports must be free and both scripts stop only the process tree they started.
- `library-real.mts` needs `data/m0/qq-credential.json` and network access to QQ Music; it seeds the temp vault with that credential and never touches repo `data/`. Set `MFR_LIBRARY_REAL_PICK=largest` to import the largest playlist instead of the smallest.

- **Scripted fake-adapter flow.** Run `node .agents/skills/verify-musicflxrid/scripts/library-check.mjs`. Exit code `0`; one JSON line with `"ok": true`, `playlists` length 2, `commuteJob.status: "done"`, `commuteJob.importedTracks: 3`, `libraryAfterCommute.tracks: 3`, `unplayableFlagged: true`, `hasOrders: true`, `bothJob.importedTracks: 5`, `libraryAfterBoth.tracks: 5`, `removedTracks: 3`, `libraryFile.version: 1`, `libraryFile.files: ["library.json"]`, `libraryFile.tracks: 2`, `libraryLeaksCredential: false`, `logLeaksCredential: false`, `logHasTiming: true`, `portReleased: true`.
- **Real-account import.** Run `npx tsx .agents/skills/verify-musicflxrid/scripts/library-real.mts`. Exit code `0`; one JSON line with `"ok": true`, `playlist.trackCount`, `importedTracks` equal to `playlistTrackCount`, `libraryTracks` equal to `importedTracks` minus `duplicatesDeduped`, `job.status: "done"`, `job.errors: []`, `elapsedMs <= 30000`, `vaultPersisted: true`, `repoDataUnchanged: true`. The measured run on 2026-12-21 imported the smallest playlist (21 tracks) in 1068 ms; with `MFR_LIBRARY_REAL_PICK=largest` it imported 821 tracks in 5011 ms with 8 tracks flagged unplayable.
- **Unit proof.** Run `npm run test:unit`. `store.test.ts`, `importer.test.ts` and `http/library.test.ts` cover dedupe, per-playlist orders, exclusive removal, partial failure, single active job, bounded job history, no credentials in jobs or logs, corrupt file handling and a 1000-track stub import under 30 seconds.
- **Storage proof.** After `library-check.mjs` or `library-real.mts` the temp `library/library.json` exists with `version: 1`, no `.tmp` file remains, and the temp data directory is removed on exit. Repo `data/` stays unchanged.

## Gotchas

- `library-check.mjs` needs `MFR_DEV_FAKE_LOGIN=1` so the fake adapter serves both `fake` and `qq`; without that flag `qq` maps to the real sidecar and fake credentials fail with `notLoggedIn`.
- `library-real.mts` uses the M0 credential from `data/m0/qq-credential.json`, which is the operator's real account; do not copy that file, the temp vault or any real playlist name into the repo or artifacts.
- `importedTracks` counts tracks returned by the provider before dedupe; `libraryTracks` can be smaller when one playlist contains duplicate track ids. The script reports `duplicatesDeduped` and only requires the counts to be self-consistent.
- Only one import job runs at a time and job history keeps 20 entries; a second start while a job runs returns 409 with the running job id.
- `mergePlaylist` merges and updates metadata; it does not delete tracks that disappeared remotely. Removal is explicit through `DELETE /api/library/playlists/:id`.
- A corrupt `library/library.json` is left untouched and every library route answers 500 `libraryUnavailable`; delete or fix the file by hand, the service never overwrites it.
- `GET /api/playlists` calls the provider on every request and is throttled by the adapter's 250 ms spacing; it is not cached.
