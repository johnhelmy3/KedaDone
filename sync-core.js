/* sync-core.js - pure sync decision logic for KedaDone. No DOM, no network.
   decide(s) says what the sync engine should do, given what is on this device
   and what is in the cloud. See docs/superpowers/plans/2026-12-29-sign-in-and-sync.md. */
(function (root) {
  'use strict';
  // s = {localEmpty, metaUid, userId, base, dirty, remoteVersion}
  // remoteVersion is null when the user has no row in the cloud yet.
  function decide(s) {
    var hasRemote = s.remoteVersion !== null && s.remoteVersion !== undefined;
    if (s.metaUid && s.metaUid !== s.userId) return hasRemote ? 'download' : 'fresh';
    if (!hasRemote) return 'upload';
    if (s.localEmpty) return 'download';
    if (!s.metaUid) return 'ask';
    if (s.remoteVersion === s.base) return s.dirty ? 'push' : 'noop';
    if (s.remoteVersion > s.base) return s.dirty ? 'ask' : 'download';
    return 'ask';
  }
  var api = { decide: decide };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SyncCore = api;
})(typeof window !== 'undefined' ? window : this);
