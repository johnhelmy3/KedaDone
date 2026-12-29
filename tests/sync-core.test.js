const test = require('node:test');
const assert = require('node:assert');
const { decide } = require('../sync-core.js');

const base = { localEmpty: false, metaUid: 'A', userId: 'A', base: 3, dirty: false, remoteVersion: 3 };
const d = (o) => decide(Object.assign({}, base, o));

test('another user\'s data on device, no cloud row -> fresh', () => assert.equal(d({ metaUid: 'B', remoteVersion: null }), 'fresh'));
test('another user\'s data on device, cloud row -> download', () => assert.equal(d({ metaUid: 'B', remoteVersion: 7 }), 'download'));
test('no cloud row -> upload', () => assert.equal(d({ metaUid: null, remoteVersion: null }), 'upload'));
test('empty device, cloud row -> download', () => assert.equal(d({ metaUid: null, localEmpty: true, remoteVersion: 2 }), 'download'));
test('never-synced device data, cloud row -> ask', () => assert.equal(d({ metaUid: null, remoteVersion: 2 }), 'ask'));
test('same version, dirty -> push', () => assert.equal(d({ dirty: true }), 'push'));
test('same version, clean -> noop', () => assert.equal(d({}), 'noop'));
test('cloud ahead, clean -> download', () => assert.equal(d({ remoteVersion: 5 }), 'download'));
test('cloud ahead, dirty -> ask', () => assert.equal(d({ remoteVersion: 5, dirty: true }), 'ask'));
test('cloud behind base -> ask', () => assert.equal(d({ remoteVersion: 1 }), 'ask'));
