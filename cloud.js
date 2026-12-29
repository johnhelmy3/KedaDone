/* cloud.js - sync engine for KedaDone. No DOM. Talks to an injected `auth` and
   `remote` (see cloud-supabase.js) so it can be tested in Node with fakes.
   The board always lives on the device; when signed in, this copies it to the
   user's own row in the cloud, guarded by a version number.
   Storage keys: kd-sync = {uid, base, dirty}; kd-backup = last local board that was replaced. */
(function (root) {
  'use strict';
  var Core = (typeof module !== 'undefined' && module.exports) ? require('./sync-core.js') : root.SyncCore;
  var META = 'kd-sync', BACKUP = 'kd-backup';

  function createCloud(deps) {
    var auth = deps.auth, remote = deps.remote, store = deps.store;
    var debounceMs = deps.debounceMs === undefined ? 1500 : deps.debounceMs;
    var user = null, pending = null, timer = null, seq = 0;
    var st = { status: 'signed_out', email: '', message: '' };
    var queue = Promise.resolve();

    function meta() {
      try { var m = JSON.parse(store.get(META) || 'null'); if (m && typeof m === 'object') return m; } catch (e) {}
      return { uid: null, base: 0, dirty: false };
    }
    function setMeta(m) { store.set(META, JSON.stringify(m)); }
    function set(status, message) {
      st = { status: status, email: user ? user.email : '', message: message || '' };
      if (deps.onState) { try { deps.onState(st); } catch (e) {} }
    }
    // Run jobs one at a time so a sync and a push never overlap.
    function enqueue(job) {
      var p = queue.then(job, job);
      queue = p.then(function () {}, function () {});
      return p;
    }

    function takeRemote(r, stash) {
      if (stash) store.set(BACKUP, JSON.stringify(deps.getLocal()));
      deps.applyRemote(r.data);
      setMeta({ uid: user.id, base: r.version, dirty: false });
    }

    // Full reconcile between this device and the cloud.
    async function sync() {
      if (!user) return;
      set('syncing');
      var r;
      try { r = await remote.fetch(user.id); } catch (e) { set('offline'); return; }
      var m = meta(), local = deps.getLocal(), empty = deps.isEmpty(local);
      var act = Core.decide({ localEmpty: empty, metaUid: m.uid, userId: user.id, base: m.base, dirty: !!m.dirty, remoteVersion: r ? r.version : null });
      try {
        if (act === 'fresh') {
          deps.resetLocal();
          setMeta({ uid: user.id, base: await remote.insert(user.id, deps.getLocal()), dirty: false });
        } else if (act === 'upload') {
          setMeta({ uid: user.id, base: await remote.insert(user.id, local), dirty: false });
        } else if (act === 'download') {
          // Never stash a board that belongs to a different account.
          takeRemote(r, !empty && (!m.uid || m.uid === user.id));
        } else if (act === 'push') {
          await push(); return;
        } else if (act === 'ask') {
          pending = r; set('conflict'); return;
        }
      } catch (e) { set('offline'); return; }
      set('synced');
    }

    // Upload local changes. Returns true when the cloud now holds them.
    async function push() {
      if (!user) return false;
      var m = meta();
      if (m.uid !== user.id) { await sync(); return st.status === 'synced'; }
      var mark = seq, v;
      try {
        v = await remote.update(user.id, deps.getLocal(), m.base);
        if (v === null) {
          var r = await remote.fetch(user.id);
          if (r) { pending = r; set('conflict'); return false; }
          v = await remote.insert(user.id, deps.getLocal());
        }
      } catch (e) { set('offline'); return false; }
      setMeta({ uid: user.id, base: v, dirty: seq !== mark });
      set('synced');
      return true;
    }

    async function enter(u) { user = u; pending = null; await sync(); }

    var api = {
      state: function () { return st; },
      start: function () {
        return enqueue(async function () {
          var u = null;
          try { u = await auth.getUser(); } catch (e) {}
          if (u) await enter(u); else { user = null; set('signed_out'); }
        });
      },
      signIn: function (email, pw) {
        return enqueue(async function () {
          var r;
          try { r = await auth.signIn(email, pw); } catch (e) { r = { error: 'offline' }; }
          if (!r || r.error || !r.user) { user = null; set('error', (r && r.error) || 'Sign-in failed'); return { ok: false }; }
          await enter(r.user);
          return { ok: true };
        });
      },
      signUp: function (email, pw) {
        return enqueue(async function () {
          var r;
          try { r = await auth.signUp(email, pw); } catch (e) { r = { error: 'offline' }; }
          if (r && r.needsConfirm) { user = null; set('needs_confirm'); return { ok: false }; }
          if (!r || r.error || !r.user) { user = null; set('error', (r && r.error) || 'Sign-up failed'); return { ok: false }; }
          await enter(r.user);
          return { ok: true };
        });
      },
      signOut: function (opts) {
        var force = !!(opts && opts.force);
        clearTimeout(timer);
        return enqueue(async function () {
          if (!user) return { ok: true };
          if (!force) {
            if (st.status === 'conflict') return { ok: false, reason: 'unsynced' };
            var m = meta();
            if (m.uid === user.id && m.dirty && !(await push())) return { ok: false, reason: 'unsynced' };
            // Device data that never reached this account (first sync failed) is unsynced too.
            if (m.uid !== user.id && !deps.isEmpty(deps.getLocal())) return { ok: false, reason: 'unsynced' };
          }
          try { await auth.signOut(); } catch (e) {}
          deps.resetLocal();
          store.remove(META);
          user = null; pending = null;
          set('signed_out');
          return { ok: true };
        });
      },
      // Call after every local save.
      noteChange: function () {
        if (!user) return;
        var m = meta();
        if (m.uid !== user.id) return;            // not reconciled yet; resolve/sync will carry the data
        seq++;
        if (!m.dirty) { m.dirty = true; setMeta(m); }
        if (st.status === 'conflict') return;
        clearTimeout(timer);
        timer = setTimeout(function () { api.flush(); }, debounceMs);
        if (timer && timer.unref) timer.unref();
      },
      flush: function () {
        clearTimeout(timer);
        return enqueue(async function () {
          if (!user || st.status === 'conflict') return;
          var m = meta();
          if (m.uid !== user.id) { await sync(); return; }
          if (m.dirty) await push();
        });
      },
      // Retry after coming back online.
      retry: function () {
        return enqueue(async function () {
          if (!user || st.status === 'conflict') return;
          var m = meta();
          if (m.uid === user.id && m.dirty) await push(); else await sync();
        });
      },
      // Answer a conflict: keep this device's board ('mine') or take the cloud copy ('cloud').
      resolve: function (choice) {
        return enqueue(async function () {
          if (!user || st.status !== 'conflict' || !pending) return;
          if (choice === 'cloud') {
            takeRemote(pending, !deps.isEmpty(deps.getLocal()));
            pending = null; set('synced'); return;
          }
          var mark = seq, v;
          try {
            v = await remote.update(user.id, deps.getLocal(), pending.version);
            if (v === null) {
              var r = await remote.fetch(user.id);
              if (r) { pending = r; set('conflict'); return; }
              v = await remote.insert(user.id, deps.getLocal());
            }
          } catch (e) { set('offline'); return; }
          setMeta({ uid: user.id, base: v, dirty: seq !== mark });
          pending = null; set('synced');
        });
      }
    };
    return api;
  }

  var out = { createCloud: createCloud };
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
  else root.createCloud = createCloud;
})(typeof window !== 'undefined' ? window : this);
