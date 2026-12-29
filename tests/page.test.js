// Loads the real index.html in jsdom with a fake Supabase client and drives the
// Account card the way a user would. Needs jsdom (npm i jsdom); skipped without it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
let jsdom = null;
try { jsdom = require(process.env.JSDOM_PATH || 'jsdom'); } catch (e) {}
const ROOT = path.join(__dirname, '..');

const FAKE = `
window.__fake = { users: { 'a@x.io': { id: 'A', pw: 'pw-a' } }, session: null, rows: {}, calls: 0 };
window.supabase = { createClient: function () {
  var F = window.__fake;
  function q(table) {
    var op = 'select', body = null, filt = {}, one = '';
    var b = {
      select: function () { return b; }, insert: function (x) { op = 'insert'; body = x; return b; },
      update: function (x) { op = 'update'; body = x; return b; },
      eq: function (k, v) { filt[k] = v; return b; },
      maybeSingle: function () { one = 'maybe'; return b; }, single: function () { one = 'single'; return b; },
      then: function (res, rej) { return run().then(res, rej); }
    };
    async function run() {
      F.calls++;
      if (op === 'insert') { if (F.rows[body.user_id]) return { data: null, error: { message: 'duplicate' } }; F.rows[body.user_id] = JSON.parse(JSON.stringify(body)); return { data: { version: body.version }, error: null }; }
      var row = F.rows[filt.user_id];
      if (op === 'update') { if (!row || row.version !== filt.version) return { data: [], error: null }; F.rows[filt.user_id] = Object.assign({}, row, JSON.parse(JSON.stringify(body))); return { data: [{ version: body.version }], error: null }; }
      return { data: row ? { data: JSON.parse(JSON.stringify(row.data)), version: row.version } : null, error: null };
    }
    return b;
  }
  return { from: q, auth: {
    getSession: async function () { return { data: { session: F.session ? { user: F.session } : null } }; },
    signInWithPassword: async function (c) { var u = F.users[c.email]; if (!u || u.pw !== c.password) return { data: {}, error: { message: 'Invalid login credentials' } }; F.session = { id: u.id, email: c.email }; return { data: { user: F.session, session: {} }, error: null }; },
    signUp: async function (c) { F.users[c.email] = { id: 'N', pw: c.password }; return { data: { user: { id: 'N', email: c.email }, session: null }, error: null }; },
    signOut: async function () { F.session = null; return { error: null }; }
  } };
} };`;

async function load(opts) {
  opts = opts || {};
  const serve = jsdom.requestInterceptor((request) => {
    const name = decodeURIComponent(new URL(request.url).pathname.replace(/^\//, ''));
    const js = { headers: { 'Content-Type': 'application/javascript' } };
    if (name === 'vendor/supabase.js') return new Response(FAKE, js);
    if (name === 'config.js' && opts.noConfig) return new Response('window.KD_CONFIG={supabaseUrl:"",supabaseKey:""};', js);
    const file = path.join(ROOT, name);
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) return new Response('', { status: 404 });
    return new Response(fs.readFileSync(file), js);
  });
  const dom = new jsdom.JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), {
    url: 'https://app.test/', runScripts: 'dangerously', resources: { interceptors: [serve] }, pretendToBeVisual: true,
  });
  await new Promise((res) => dom.window.addEventListener('load', res));
  await tick(dom);
  return dom;
}
const tick = (dom) => new Promise((res) => dom.window.setTimeout(res, 30));
const ev = (dom, code) => dom.window.eval(code);
const click = async (dom, sel) => { const b = dom.window.document.querySelector(sel); assert.ok(b, 'button ' + sel); b.click(); await tick(dom); };
const board = (dom) => JSON.parse(dom.window.localStorage.getItem('signal-board-v2'));

test('page: signed out works as before; sign in, sync, sign out, sign back in', { skip: !jsdom && 'jsdom not installed' }, async () => {
  const dom = await load();
  const F = dom.window.__fake;
  // signed out: adding a task saves locally and never calls the server
  ev(dom, "T.unshift(norm({id:'t1',t:'Buy milk',cat:C.cats[0].id,st:C.sts[0].id}));commit()");
  assert.equal(board(dom).tasks[0].t, 'Buy milk');
  assert.equal(F.calls, 0);
  assert.equal(ev(dom, 'CLOUD.state().status'), 'signed_out');

  // Account card on the More screen
  ev(dom, "V='more';draw()");
  const doc = dom.window.document;
  assert.ok(doc.getElementById('dl-ce') && doc.getElementById('dl-cp'));

  // wrong password shows the server's message and syncs nothing
  doc.getElementById('dl-ce').value = 'a@x.io'; doc.getElementById('dl-cp').value = 'wrong';
  await click(dom, '[data-d="c_in"]');
  assert.match(doc.getElementById('app').textContent, /Invalid login credentials/);
  assert.equal(F.calls, 0);

  // sign in: the device board is uploaded
  doc.getElementById('dl-ce').value = 'a@x.io'; doc.getElementById('dl-cp').value = 'pw-a';
  await click(dom, '[data-d="c_in"]');
  assert.equal(ev(dom, 'CLOUD.state().status'), 'synced');
  assert.equal(F.rows.A.version, 1);
  assert.equal(F.rows.A.data.tasks[0].t, 'Buy milk');
  assert.match(doc.getElementById('app').textContent, /Signed in as\s+a@x\.io/);
  assert.equal(doc.getElementById('dl-cp'), null);                 // form gone
  assert.equal(doc.getElementById('sv').textContent, 'Synced');

  // an edit reaches the account and bumps the version
  ev(dom, "T.unshift(norm({id:'t2',t:'Call bank',cat:C.cats[0].id,st:C.sts[0].id}));commit()");
  await ev(dom, 'CLOUD.flush()');
  assert.equal(F.rows.A.version, 2);
  assert.equal(F.rows.A.data.tasks.length, 2);

  // sign out clears the device
  ev(dom, "V='more';draw()");
  await click(dom, '[data-d="c_out"]');
  assert.equal(ev(dom, 'CLOUD.state().status'), 'signed_out');
  assert.equal(board(dom).tasks.length, 0);
  assert.equal(ev(dom, 'T.length'), 0);
  assert.equal(dom.window.localStorage.getItem('kd-sync'), null);
  assert.equal(F.rows.A.data.tasks.length, 2);                      // still in the account

  // sign back in: the board returns
  doc.getElementById('dl-ce').value = 'a@x.io'; doc.getElementById('dl-cp').value = 'pw-a';
  await click(dom, '[data-d="c_in"]');
  assert.deepEqual(ev(dom, 'T.map(function(x){return x.t})'), ['Call bank', 'Buy milk']);
  assert.equal(F.rows.A.version, 2);                                // download did not write
  dom.window.close();
});

test('page: conflict choice appears and "Use account copy" replaces the device board', { skip: !jsdom && 'jsdom not installed' }, async () => {
  const dom = await load();
  const F = dom.window.__fake, doc = dom.window.document;
  F.rows.A = { user_id: 'A', version: 6, data: { cfg: {}, tasks: [{ id: 'c1', t: 'From account' }], arch: [] } };
  ev(dom, "T.unshift(norm({id:'t1',t:'On device',cat:C.cats[0].id,st:C.sts[0].id}));commit();V='more';draw()");
  doc.getElementById('dl-ce').value = 'a@x.io'; doc.getElementById('dl-cp').value = 'pw-a';
  await click(dom, '[data-d="c_in"]');
  assert.equal(ev(dom, 'CLOUD.state().status'), 'conflict');
  assert.ok(doc.querySelector('[data-d="c_mine"]') && doc.querySelector('[data-d="c_cloud"]'));
  assert.equal(F.rows.A.version, 6);
  // signing out now is refused, then offered as a forced choice
  await click(dom, '[data-d="c_out"]');
  assert.ok(doc.querySelector('[data-d="c_outf"]'));
  assert.equal(ev(dom, 'T[0].t'), 'On device');
  await click(dom, '[data-d="c_cloud"]');
  assert.equal(ev(dom, 'CLOUD.state().status'), 'synced');
  assert.equal(ev(dom, 'T[0].t'), 'From account');
  assert.equal(JSON.parse(dom.window.localStorage.getItem('kd-backup')).tasks[0].t, 'On device');
  dom.window.close();
});

test('page: Arabic labels, and a clear message when accounts are not configured', { skip: !jsdom && 'jsdom not installed' }, async () => {
  const ar = await load();
  await click(ar, '[data-d="lang"]');
  ev(ar, "V='more';draw()");
  assert.match(ar.window.document.getElementById('app').textContent, /الحساب/);
  assert.match(ar.window.document.getElementById('app').textContent, /تسجيل الدخول/);
  ar.window.close();

  const off = await load({ noConfig: true });
  assert.ok(!ev(off, 'window.CLOUD'));
  ev(off, "V='more';draw()");
  assert.match(off.window.document.getElementById('app').textContent, /Accounts are not available right now/);
  ev(off, "T.unshift(norm({id:'t1',t:'Still works',cat:C.cats[0].id,st:C.sts[0].id}));commit()");
  assert.equal(board(off).tasks[0].t, 'Still works');
  off.window.close();
});
