const test = require('node:test');
const assert = require('node:assert');
const { createCloud } = require('../cloud.js');

// ---- in-memory fakes ---------------------------------------------------
function rig(opts) {
  opts = opts || {};
  const r = {
    rows: opts.rows || {},            // uid -> {data, version}
    users: opts.users || { 'a@x.io': { id: 'A', pw: 'pw-a' }, 'b@x.io': { id: 'B', pw: 'pw-b' } },
    session: opts.session || null,    // {id,email}
    kv: Object.assign({}, opts.kv),
    local: opts.local === undefined ? { tasks: [{ id: 't1' }] } : opts.local,
    fail: false, inserts: [], updates: [], resets: 0, states: [], confirm: !!opts.confirm,
  };
  const net = () => { if (r.fail) throw new Error('network'); };
  r.cloud = createCloud({
    debounceMs: 1e9,
    auth: {
      getUser: async () => r.session,
      signIn: async (email, pw) => {
        const u = r.users[email];
        if (!u || u.pw !== pw) return { error: 'Invalid login credentials' };
        r.session = { id: u.id, email }; return { user: r.session };
      },
      signUp: async (email, pw) => {
        if (r.confirm) return { needsConfirm: true };
        r.users[email] = { id: 'N', pw }; r.session = { id: 'N', email }; return { user: r.session };
      },
      signOut: async () => { r.session = null; },
    },
    remote: {
      fetch: async (uid) => { net(); const x = r.rows[uid]; return x ? { data: JSON.parse(JSON.stringify(x.data)), version: x.version } : null; },
      insert: async (uid, data) => { net(); r.inserts.push({ uid, data: JSON.parse(JSON.stringify(data)) }); r.rows[uid] = { data: JSON.parse(JSON.stringify(data)), version: 1 }; return 1; },
      update: async (uid, data, base) => { net(); const snap = JSON.parse(JSON.stringify(data)); if (r.gate) await r.gate; const x = r.rows[uid]; if (!x || x.version !== base) return null; r.updates.push({ uid, base }); r.rows[uid] = { data: snap, version: base + 1 }; return base + 1; },
    },
    store: { get: (k) => (k in r.kv ? r.kv[k] : null), set: (k, v) => { r.kv[k] = v; }, remove: (k) => { delete r.kv[k]; } },
    getLocal: () => r.local,
    isEmpty: (p) => !p || !p.tasks || p.tasks.length === 0,
    applyRemote: (d) => { r.local = d; },
    resetLocal: () => { r.resets++; r.local = { tasks: [] }; },
    onState: (s) => r.states.push(s.status),
  });
  r.meta = () => JSON.parse(r.kv['kd-sync'] || 'null');
  return r;
}
const syncedA = (extra) => Object.assign({
  session: { id: 'A', email: 'a@x.io' },
  rows: { A: { data: { tasks: [{ id: 't1' }] }, version: 3 } },
  kv: { 'kd-sync': JSON.stringify({ uid: 'A', base: 3, dirty: false }) },
}, extra);

// ---- tests -------------------------------------------------------------
test('first sign-in with no cloud row uploads the local board', async () => {
  const r = rig();
  const res = await r.cloud.signIn('a@x.io', 'pw-a');
  assert.equal(res.ok, true);
  assert.deepEqual(r.rows.A, { data: { tasks: [{ id: 't1' }] }, version: 1 });
  assert.deepEqual(r.meta(), { uid: 'A', base: 1, dirty: false });
  assert.equal(r.cloud.state().status, 'synced');
  assert.equal(r.cloud.state().email, 'a@x.io');
});

test('sign-in on an empty device downloads the cloud board', async () => {
  const r = rig({ local: { tasks: [] }, rows: { A: { data: { tasks: [{ id: 'c1' }] }, version: 4 } } });
  await r.cloud.signIn('a@x.io', 'pw-a');
  assert.deepEqual(r.local, { tasks: [{ id: 'c1' }] });
  assert.deepEqual(r.meta(), { uid: 'A', base: 4, dirty: false });
  assert.equal(r.kv['kd-backup'], undefined);
});

test('never-synced device data + cloud row asks; choosing cloud stashes local first', async () => {
  const r = rig({ rows: { A: { data: { tasks: [{ id: 'c1' }] }, version: 4 } } });
  await r.cloud.signIn('a@x.io', 'pw-a');
  assert.equal(r.cloud.state().status, 'conflict');
  assert.deepEqual(r.local, { tasks: [{ id: 't1' }] });      // untouched while asking
  assert.equal(r.rows.A.version, 4);
  await r.cloud.resolve('cloud');
  assert.deepEqual(JSON.parse(r.kv['kd-backup']), { tasks: [{ id: 't1' }] });
  assert.deepEqual(r.local, { tasks: [{ id: 'c1' }] });
  assert.deepEqual(r.meta(), { uid: 'A', base: 4, dirty: false });
  assert.equal(r.cloud.state().status, 'synced');
});

test('conflict resolved with "mine" overwrites the cloud and bumps the version', async () => {
  const r = rig({ rows: { A: { data: { tasks: [{ id: 'c1' }] }, version: 4 } } });
  await r.cloud.signIn('a@x.io', 'pw-a');
  await r.cloud.resolve('mine');
  assert.deepEqual(r.rows.A, { data: { tasks: [{ id: 't1' }] }, version: 5 });
  assert.deepEqual(r.meta(), { uid: 'A', base: 5, dirty: false });
  assert.equal(r.cloud.state().status, 'synced');
});

test('a change is pushed on flush and the version goes up by one', async () => {
  const r = rig(syncedA());
  await r.cloud.start();
  r.local = { tasks: [{ id: 't1' }, { id: 't2' }] };
  r.cloud.noteChange();
  assert.equal(r.meta().dirty, true);
  await r.cloud.flush();
  assert.deepEqual(r.rows.A, { data: { tasks: [{ id: 't1' }, { id: 't2' }] }, version: 4 });
  assert.deepEqual(r.meta(), { uid: 'A', base: 4, dirty: false });
});

test('RF1: cloud moved on while this device has unsynced edits -> conflict, cloud untouched', async () => {
  const r = rig(syncedA());
  await r.cloud.start();
  r.rows.A = { data: { tasks: [{ id: 'other-device' }] }, version: 4 };   // another device saved
  r.local = { tasks: [{ id: 'mine' }] };
  r.cloud.noteChange();
  await r.cloud.flush();
  assert.equal(r.cloud.state().status, 'conflict');
  assert.deepEqual(r.rows.A, { data: { tasks: [{ id: 'other-device' }] }, version: 4 });
  assert.deepEqual(r.local, { tasks: [{ id: 'mine' }] });
});

test('RF2: second person on the same phone never receives or uploads the first person\'s board', async () => {
  const r = rig({ kv: { 'kd-sync': JSON.stringify({ uid: 'A', base: 3, dirty: false }) }, local: { tasks: [{ id: 'A-secret' }] } });
  await r.cloud.signIn('b@x.io', 'pw-b');
  assert.equal(r.resets, 1);
  assert.deepEqual(r.inserts, [{ uid: 'B', data: { tasks: [] } }]);
  assert.deepEqual(r.local, { tasks: [] });
  assert.equal(r.kv['kd-backup'], undefined);
  assert.deepEqual(r.meta(), { uid: 'B', base: 1, dirty: false });
});

test('RF2b: second person with an existing cloud board gets theirs, and the first board is not stashed', async () => {
  const r = rig({ kv: { 'kd-sync': JSON.stringify({ uid: 'A', base: 3, dirty: true }) }, local: { tasks: [{ id: 'A-secret' }] },
    rows: { B: { data: { tasks: [{ id: 'b1' }] }, version: 2 } } });
  await r.cloud.signIn('b@x.io', 'pw-b');
  assert.deepEqual(r.local, { tasks: [{ id: 'b1' }] });
  assert.equal(r.kv['kd-backup'], undefined);
  assert.equal(r.inserts.length + r.updates.length, 0);
});

test('RF3: offline save keeps the change and uploads it on the next flush', async () => {
  const r = rig(syncedA());
  await r.cloud.start();
  r.local = { tasks: [{ id: 'offline-edit' }] };
  r.fail = true;
  r.cloud.noteChange();
  await r.cloud.flush();
  assert.equal(r.cloud.state().status, 'offline');
  assert.equal(r.meta().dirty, true);
  assert.equal(r.rows.A.version, 3);
  r.fail = false;
  await r.cloud.flush();
  assert.equal(r.cloud.state().status, 'synced');
  assert.deepEqual(r.rows.A, { data: { tasks: [{ id: 'offline-edit' }] }, version: 4 });
  assert.equal(r.meta().dirty, false);
});

test('RF4: sign-out with unsynced changes is refused unless forced', async () => {
  const r = rig(syncedA());
  await r.cloud.start();
  r.local = { tasks: [{ id: 'unsynced' }] };
  r.fail = true;
  r.cloud.noteChange();
  const res = await r.cloud.signOut();
  assert.deepEqual(res, { ok: false, reason: 'unsynced' });
  assert.notEqual(r.session, null);
  assert.equal(r.resets, 0);
  assert.deepEqual(r.local, { tasks: [{ id: 'unsynced' }] });
  const forced = await r.cloud.signOut({ force: true });
  assert.equal(forced.ok, true);
  assert.equal(r.session, null);
  assert.equal(r.resets, 1);
  assert.equal(r.kv['kd-sync'], undefined);
  assert.equal(r.cloud.state().status, 'signed_out');
});

test('sign-out with unsynced changes pushes them first when online', async () => {
  const r = rig(syncedA());
  await r.cloud.start();
  r.local = { tasks: [{ id: 'last-edit' }] };
  r.cloud.noteChange();
  const res = await r.cloud.signOut();
  assert.equal(res.ok, true);
  assert.deepEqual(r.rows.A, { data: { tasks: [{ id: 'last-edit' }] }, version: 4 });
  assert.equal(r.resets, 1);
});

test('clean sign-out clears the device and the sync record', async () => {
  const r = rig(syncedA());
  await r.cloud.start();
  const res = await r.cloud.signOut();
  assert.equal(res.ok, true);
  assert.equal(r.updates.length, 0);
  assert.equal(r.resets, 1);
  assert.equal(r.kv['kd-sync'], undefined);
  assert.equal(r.cloud.state().status, 'signed_out');
  assert.equal(r.cloud.state().email, '');
});

test('sign-out during an unresolved conflict is refused unless forced', async () => {
  const r = rig({ rows: { A: { data: { tasks: [{ id: 'c1' }] }, version: 4 } } });
  await r.cloud.signIn('a@x.io', 'pw-a');
  assert.deepEqual(await r.cloud.signOut(), { ok: false, reason: 'unsynced' });
  assert.equal(r.resets, 0);
});

test('RF5: sign-up that needs email confirmation reports it and touches nothing', async () => {
  const r = rig({ confirm: true });
  const res = await r.cloud.signUp('new@x.io', 'pw-n');
  assert.equal(res.ok, false);
  assert.equal(r.cloud.state().status, 'needs_confirm');
  assert.equal(r.inserts.length, 0);
  assert.equal(r.kv['kd-sync'], undefined);
});

test('wrong password reports the error and touches nothing', async () => {
  const r = rig();
  const res = await r.cloud.signIn('a@x.io', 'nope');
  assert.equal(res.ok, false);
  assert.equal(r.cloud.state().status, 'error');
  assert.equal(r.cloud.state().message, 'Invalid login credentials');
  assert.equal(r.inserts.length, 0);
});

test('start with no session is signed out; start offline with a session reports offline and keeps local', async () => {
  const r = rig();
  await r.cloud.start();
  assert.equal(r.cloud.state().status, 'signed_out');
  const o = rig(syncedA());
  o.fail = true;
  await o.cloud.start();
  assert.equal(o.cloud.state().status, 'offline');
  assert.deepEqual(o.local, { tasks: [{ id: 't1' }] });
});

test('an edit made while a push is in flight stays marked unsynced', async () => {
  const r = rig(syncedA());
  await r.cloud.start();
  r.local = { tasks: [{ id: 'first' }] };
  r.cloud.noteChange();
  let open; r.gate = new Promise((res) => { open = res; });   // hold the upload mid-flight
  const p = r.cloud.flush();
  await new Promise((res) => setImmediate(res));               // let the push reach the network call
  r.local = { tasks: [{ id: 'second' }] };
  r.cloud.noteChange();
  open(); r.gate = null;
  await p;
  assert.deepEqual(r.rows.A.data, { tasks: [{ id: 'first' }] });
  assert.equal(r.meta().dirty, true);
  await r.cloud.flush();
  assert.deepEqual(r.rows.A.data, { tasks: [{ id: 'second' }] });
  assert.equal(r.meta().dirty, false);
});
