# Sign-in and Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user can create an account, sign in, and have their board follow them across devices, with nobody able to see anyone else's data.

**Architecture:** The app stays offline-first: the board lives in localStorage exactly as today. When signed in, a small sync engine copies the whole board to the user's row in `public.boards`, guarded by a version number so two devices cannot silently overwrite each other. Until a user signs in, the app behaves exactly as it does now.

**Tech Stack:** Plain browser JavaScript (no build step), supabase-js UMD build vendored in `vendor/`, Node's built-in test runner (`node --test`) for the sync logic.

**Spec:** `docs/design/2026-12-29-public-launch-design.md` (build-order step 2). Database: `supabase/schema.sql`, already applied.

## Global Constraints

- No build step; files are served as-is by GitHub Pages and cached by `sw.js`.
- Signed-out behaviour must not change: same localStorage key, same data shape.
- Never overwrite a non-empty local board without first stashing a copy (`kd-backup`).
- Only the publishable key ships in the app. No service-role key, no passwords in code.
- Incremental edits to `index.html` and `daily.js`; no rewrites or reformatting.
- New user-facing text exists in English and Arabic.
- Email + password sign-in only in this plan. Google sign-in is a later plan (needs a Google Cloud OAuth client).

## Review Focus

1. Two devices edit while one is offline: the second save must not erase the first; the user chooses which copy to keep.
2. A second person signs in on the same phone: they must never receive or upload the first person's board.
3. Save while offline: changes stay on the device, marked unsynced, and upload on the next successful sync.
4. Sign-out with unsynced changes: refused unless the user explicitly forces it.
5. Sign-up when email confirmation is required: no session yet; the user is told to confirm, not shown an error.

## File Structure

| File | Responsibility |
|---|---|
| `sync-core.js` (new) | Pure decision logic: given local/remote state, what should sync do |
| `cloud.js` (new) | Sync engine: session, load, save, conflict, sign-out. Talks to injected `auth` and `remote` |
| `cloud-supabase.js` (new) | Thin adapters from supabase-js to the `auth` / `remote` shapes |
| `config.js` (new) | Project URL and publishable key |
| `vendor/supabase.js` (new) | supabase-js UMD build + licence |
| `index.html` (modify) | Load scripts, start engine after local load, mark changes, Account card |
| `daily.js` (modify) | Add EN/AR strings for the Account card |
| `sw.js` (modify) | Cache the new files; bump cache name |
| `tests/*.test.js` (new) | Node tests for `sync-core.js` and `cloud.js` |

---

### Task 1: Sync decision logic

**Files:** Create `sync-core.js`, `tests/sync-core.test.js`

**Interfaces:**
- Produces: `SyncCore.decide(s) -> 'upload'|'download'|'push'|'noop'|'ask'|'fresh'` where
  `s = {localEmpty:boolean, metaUid:string|null, userId:string, base:number, dirty:boolean, remoteVersion:number|null}`.
  Exposed as `window.SyncCore` in the browser and `module.exports` in Node.

Decision table (first matching row wins):

| metaUid | remoteVersion | other | result |
|---|---|---|---|
| another user's id | null | | `fresh` (blank board for this user) |
| another user's id | number | | `download` |
| any | null | | `upload` |
| any | number | localEmpty | `download` |
| null | number | | `ask` |
| same user | == base | dirty | `push` |
| same user | == base | not dirty | `noop` |
| same user | > base | not dirty | `download` |
| same user | > base | dirty | `ask` |
| same user | < base | | `ask` |

- [x] **Step 1:** Write `tests/sync-core.test.js` with one test per table row (10 tests), asserting the exact result string.
- [x] **Step 2:** Run `node --test tests/*.test.js` and confirm they fail (module missing).
- [x] **Step 3:** Implement `decide` in `sync-core.js`.
- [x] **Step 4:** Run `node --test tests/*.test.js`; expect 10 passing.
- [x] **Step 5:** Commit.

### Task 2: Sync engine

**Files:** Create `cloud.js`, `tests/cloud.test.js`

**Interfaces:**
- Consumes: `SyncCore.decide`.
- Produces: `createCloud(deps) -> cloud`, exposed as `window.createCloud` / `module.exports`.
  - `deps.auth`: `{getUser(): Promise<{id,email}|null>, signIn(email,pw): Promise<{user?,error?}>, signUp(email,pw): Promise<{user?,needsConfirm?,error?}>, signOut(): Promise<void>}`
  - `deps.remote`: `{fetch(uid): Promise<{data,version}|null>, insert(uid,data): Promise<number>, update(uid,data,base): Promise<number|null>}` (`update` returns the new version, or `null` when the stored version is no longer `base`). Network failure = rejected promise.
  - `deps.store`: `{get(k), set(k,v), remove(k)}` (string values)
  - `deps.getLocal(): object`, `deps.isEmpty(payload): boolean`, `deps.applyRemote(data)`, `deps.resetLocal()`, `deps.onState(state)`
  - `cloud.start()`, `cloud.signIn(email,pw)`, `cloud.signUp(email,pw)`, `cloud.signOut({force})`, `cloud.noteChange()`, `cloud.flush()`, `cloud.resolve('mine'|'cloud')`, `cloud.retry()`, `cloud.state()`
  - `state = {status:'signed_out'|'syncing'|'synced'|'offline'|'conflict'|'needs_confirm'|'error', email:string, message:string}`
- Storage keys: `kd-sync` = JSON `{uid, base, dirty}`; `kd-backup` = JSON of the last local board that was replaced.
- `noteChange()` sets `dirty` and schedules `flush()` after 1500 ms; `flush()` pushes with `remote.update(uid, local, base)`.

- [x] **Step 1:** Write `tests/cloud.test.js` using in-memory fakes for `auth`, `remote`, `store`. Tests:
  - first sign-in, no cloud row: local board is inserted, meta = `{uid, base:1, dirty:false}`, status `synced`
  - sign-in on an empty device: cloud board is applied locally, base = cloud version
  - local never synced + cloud row exists: status `conflict`; `resolve('cloud')` stashes local in `kd-backup` then applies cloud; `resolve('mine')` overwrites cloud and bumps version
  - `noteChange` then `flush`: remote version goes base+1, dirty false
  - Review Focus 1: remote moved on (update returns null) while dirty: status `conflict`, remote data untouched
  - Review Focus 2: meta belongs to user A, user B signs in with no cloud row: `resetLocal` called, B's row is a blank board, A's data never passed to `remote.insert`
  - Review Focus 3: `remote.update` rejects: status `offline`, dirty stays true; next `flush` succeeds and clears it
  - Review Focus 4: `signOut()` while dirty and remote rejecting returns `{ok:false, reason:'unsynced'}` and stays signed in; `signOut({force:true})` signs out, calls `resetLocal`, removes `kd-sync`
  - clean `signOut()`: pushes nothing, `resetLocal` called, `kd-sync` removed, status `signed_out`
  - Review Focus 5: `signUp` returning `needsConfirm`: status `needs_confirm`, no remote calls
  - `signIn` with wrong password: status `error`, message from auth, no remote calls
- [x] **Step 2:** Run `node --test tests/*.test.js`; confirm the new tests fail.
- [x] **Step 3:** Implement `createCloud` in `cloud.js`.
- [x] **Step 4:** Run `node --test tests/*.test.js`; all pass.
- [x] **Step 5:** Commit.

### Task 3: Wire into the app

**Files:** Create `config.js`, `cloud-supabase.js`, `vendor/supabase.js`, `vendor/supabase-LICENSE`; modify `index.html`, `daily.js`, `sw.js`

**Interfaces:**
- Consumes: `createCloud`, `window.supabase.createClient`, `window.KD_CONFIG = {supabaseUrl, supabaseKey}`.
- Produces: `window.CLOUD` (the engine instance) or `null` when config is empty or the library failed to load.
- `cloud-supabase.js`: `supabaseAuth(client)` and `supabaseRemote(client)` returning the Task 2 shapes. `remote.update` uses `.update({data, version: base+1, updated_at}).eq('user_id', uid).eq('version', base).select('version')` and returns `null` on zero rows.

- [x] **Step 1:** Vendor supabase-js UMD (`npm pack @supabase/supabase-js`, copy `dist/umd/supabase.js` and the licence). Record the version in the commit message.
- [x] **Step 2:** `config.js` with the KedaDone project URL and publishable key.
- [x] **Step 3:** `cloud-supabase.js` adapters.
- [x] **Step 4:** `index.html`: add script tags before `daily.js`; at the end of the local branch of `init()` create `window.CLOUD` and call `start()`; in `save()` local branch call `CLOUD && CLOUD.noteChange()`; `applyRemote` = `applyData` + write localStorage + `draw()` without calling `noteChange`; `resetLocal` = restore the default blank board.
- [x] **Step 5:** Account card at the top of the More screen (`moreV()` in `daily.js`, which is already bilingual): email, password, "Sign in", "Create account"; when signed in: email, sync status, "Sign out"; in `conflict`: "Keep this device" / "Use account copy"; when offline: "Try again"; when sign-out is refused: "Sign out anyway". Click handlers `data-d="c_in"|"c_up"|"c_out"|"c_outf"|"c_mine"|"c_cloud"|"c_retry"`. EN + AR strings in `daily.js`.
- [x] **Step 6:** `sw.js`: add the new files to `ASSETS`; cache name `signal-board-v4`; ignore requests to other origins so account-server responses are never served from cache.
- [x] **Step 7:** Verify: `node --test tests/*.test.js` passes, including `tests/page.test.js`, which drives the real `index.html` in jsdom against a fake server (`npm i jsdom`; skipped without it); the inline script of `index.html` and each new `.js` pass `node --check`; with `KD_CONFIG` emptied, `window.CLOUD` is `null` and the Account card shows "not configured".
- [x] **Step 8:** Commit.

### Task 4: Live check (needs John; after merge to `main`)

- [ ] Supabase dashboard: Authentication → URL Configuration → Site URL = the app's address.
- [ ] Create an account in the app; confirm by email; sign in; status shows synced.
- [ ] SQL check: exactly one row in `public.boards` for that user, `version` rises after an edit.
- [ ] Second browser: sign in; the board appears.
- [ ] Edit on device 1 offline and on device 2 online; reconnect device 1; the conflict choice appears.
- [ ] Sign out; the board is cleared from the device; sign in; it returns.
- [ ] Rollback: revert the merge commit on `main`; local boards are untouched because the storage key and shape did not change.
