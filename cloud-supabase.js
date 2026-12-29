/* cloud-supabase.js - thin adapters from supabase-js to the `auth` and `remote`
   shapes cloud.js expects. Network or server failure in `remote` = thrown error. */
(function (root) {
  'use strict';
  function who(u) { return { id: u.id, email: u.email || '' }; }
  function auth(client) {
    return {
      getUser: async function () {
        var r = await client.auth.getSession();
        var u = r && r.data && r.data.session && r.data.session.user;
        return u ? who(u) : null;
      },
      signIn: async function (email, pw) {
        var r = await client.auth.signInWithPassword({ email: email, password: pw });
        if (r.error || !r.data || !r.data.user) return { error: (r.error && r.error.message) || 'Sign-in failed' };
        return { user: who(r.data.user) };
      },
      signUp: async function (email, pw) {
        var r = await client.auth.signUp({ email: email, password: pw, options: { emailRedirectTo: location.origin + location.pathname } });
        if (r.error) return { error: r.error.message };
        if (!r.data || !r.data.session || !r.data.user) return { needsConfirm: true };
        return { user: who(r.data.user) };
      },
      signOut: async function () { await client.auth.signOut({ scope: 'local' }); }
    };
  }
  function remote(client) {
    function check(r) { if (r.error) throw new Error(r.error.message || 'request failed'); return r.data; }
    return {
      fetch: async function (uid) {
        var d = check(await client.from('boards').select('data,version').eq('user_id', uid).maybeSingle());
        return d ? { data: d.data, version: Number(d.version) } : null;
      },
      insert: async function (uid, data) {
        var d = check(await client.from('boards').insert({ user_id: uid, data: data, version: 1 }).select('version').single());
        return Number(d.version);
      },
      // Returns the new version, or null when the stored version is no longer `base`.
      update: async function (uid, data, base) {
        var d = check(await client.from('boards')
          .update({ data: data, version: base + 1, updated_at: new Date().toISOString() })
          .eq('user_id', uid).eq('version', base).select('version'));
        return d && d.length ? Number(d[0].version) : null;
      }
    };
  }
  root.KDSupabase = { auth: auth, remote: remote };
})(window);
