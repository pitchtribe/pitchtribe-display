'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../lib/app');

// The phone players' part of the payload (url, players, claims) is covered in play.test.js.
const gameOnly = ({ play, ...rest }) => { assert.equal(typeof play.url, 'string'); return rest; };

test('Bingo calendar export includes confirmed events and the screen follows game calls', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pitchtribe-bingo-test-'));
  const context = createApp({ dataDir, sportsFetch: async () => ({ ok: false }), feedsFetch: async () => ({ ok: false }), log: () => {} });
  const server = await new Promise((resolve) => {
    const listener = context.app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => { context.close(); server.closeAllConnections(); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function call(method, url, body, headers = {}) {
    const response = await fetch(base + url, { method, headers: {
      ...(cookie ? { cookie } : {}), 'x-pitchtribe': '1', ...(body ? { 'content-type': 'application/json' } : {}), ...headers,
    }, body: body ? JSON.stringify(body) : undefined });
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return { status: response.status, body: await response.json() };
  }
  assert.equal((await call('GET', '/api/bingo')).status, 401);
  assert.equal((await call('POST', '/api/auth/setup', { clubName: 'Club', password: 'correct horseA1!' })).status, 200);
  const events = [
    { date: '2026-12-11', start: '19:45', title: 'Club Bingo', venue: 'Pavilion', confirmed: true },
    { date: '2027-01-29', start: '19:45', title: 'Provisional', venue: 'Pavilion', confirmed: false },
  ];
  assert.equal((await call('PUT', '/api/bingo/events', { events })).status, 200);
  const exportData = await call('GET', '/api/bingo/calendar-export');
  assert.deepEqual(exportData.body.events.map((event) => event.title), ['Club Bingo']);
  assert.equal((await call('PUT', '/api/bingo/events', { events: [{ ...events[0], date: 'invalid' }] })).status, 400);
  assert.equal((await call('POST', '/api/bingo/game', { action: 'call', number: 42 })).status, 200);
  assert.deepEqual((await call('GET', '/api/bingo/game')).body, { called: [42], current: 42 });
  assert.equal((await call('POST', '/api/bingo/game', { action: 'call', number: 42 })).status, 400);
  assert.deepEqual((await call('POST', '/api/bingo/game', { action: 'undo' })).body, { called: [], current: null });
  assert.equal((await fetch(base + '/bingo-screen/')).status, 200);
});

test('Bingo takeover: set and clear per screen or for all, manifest field, push on every call', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pitchtribe-bingo-test-'));
  const context = createApp({ dataDir, sportsFetch: async () => ({ ok: false }), feedsFetch: async () => ({ ok: false }), log: () => {} });
  const server = await new Promise((resolve) => {
    const listener = context.app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const ac = new AbortController();
  t.after(() => { ac.abort(); context.close(); server.closeAllConnections(); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function call(method, url, body) {
    const response = await fetch(base + url, { method, headers: {
      ...(cookie ? { cookie } : {}), 'x-pitchtribe': '1', ...(body ? { 'content-type': 'application/json' } : {}),
    }, body: body ? JSON.stringify(body) : undefined });
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return { status: response.status, body: await response.json() };
  }
  await call('POST', '/api/auth/setup', { clubName: 'Club', password: 'correct horseA1!' });
  await call('GET', '/api/player/bar/manifest');
  await call('GET', '/api/player/lounge/manifest');
  assert.equal((await call('GET', '/api/player/bar/manifest')).body.takeover, null);

  // Only signed-in users can take over a screen.
  const saved = cookie;
  cookie = '';
  assert.equal((await call('PATCH', '/api/screens/bar', { takeover: 'bingo' })).status, 401);
  assert.equal((await call('POST', '/api/screens/takeover', { mode: 'bingo' })).status, 401);
  assert.equal((await call('PUT', '/api/bingo/calls', { calls: 'cheeky' })).status, 401);
  cookie = saved;
  assert.equal((await call('PATCH', '/api/screens/bar', { takeover: 'karaoke' })).status, 400);

  let r = await call('PATCH', '/api/screens/bar', { takeover: 'bingo' });
  assert.equal(r.status, 200);
  assert.equal(r.body.takeover.mode, 'bingo');
  let manifest = (await call('GET', '/api/player/bar/manifest')).body;
  assert.equal(manifest.takeover.mode, 'bingo');
  assert.deepEqual(gameOnly(manifest.takeover.bingo), { game: { called: [], current: null }, voice: true, calls: 'clean' });
  assert.equal((await call('GET', '/api/player/lounge/manifest')).body.takeover, null, 'other screens keep their playlist');

  // A screen in Bingo mode is pushed each call, undo and reset.
  const stream = await fetch(`${base}/api/player/bar/events`, { signal: ac.signal });
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const nextBingo = async () => {
    for (;;) {
      const match = text.match(/event: bingo\ndata: (.*)\n\n/);
      if (match) { text = text.slice(match.index + match[0].length); return JSON.parse(match[1]); }
      const { value, done } = await reader.read();
      if (done) throw new Error('stream ended');
      text += decoder.decode(value);
    }
  };
  await call('POST', '/api/bingo/game', { action: 'call', number: 7 });
  assert.deepEqual(gameOnly(await nextBingo()), { game: { called: [7], current: 7 }, voice: true, calls: 'clean' });
  assert.deepEqual((await call('PUT', '/api/bingo/voice', { voice: false })).body, { voice: false });
  assert.equal((await call('PUT', '/api/bingo/voice', { voice: 'loud' })).status, 400);
  assert.deepEqual((await call('PUT', '/api/bingo/calls', { calls: 'cheeky' })).body, { calls: 'cheeky' });
  assert.equal((await call('PUT', '/api/bingo/calls', { calls: 'rude' })).status, 400);
  assert.equal((await call('GET', '/api/bingo')).body.calls, 'cheeky');
  await call('POST', '/api/bingo/game', { action: 'call', number: 76 });
  assert.deepEqual(gameOnly(await nextBingo()), { game: { called: [7, 76], current: 76 }, voice: false, calls: 'cheeky' });
  await call('POST', '/api/bingo/game', { action: 'undo' });
  assert.deepEqual((await nextBingo()).game, { called: [7], current: 7 });
  await call('POST', '/api/bingo/game', { action: 'reset' });
  assert.deepEqual((await nextBingo()).game, { called: [], current: null });
  assert.deepEqual((await call('GET', '/api/bingo/game')).body, { called: [], current: null }, 'public game stays read-only and unchanged in shape');

  // All screens at once, then back to the playlist.
  r = await call('POST', '/api/screens/takeover', { mode: 'bingo' });
  assert.deepEqual(r.body.screens.map((s) => s.takeover.mode).sort(), ['bingo', 'bingo']);
  assert.equal((await call('GET', '/api/player/lounge/manifest')).body.takeover.mode, 'bingo');
  r = await call('POST', '/api/screens/takeover', { mode: null, screenIds: ['lounge'] });
  assert.equal(r.body.screens[0].takeover, null);
  assert.equal((await call('GET', '/api/player/lounge/manifest')).body.takeover, null);
  assert.equal((await call('POST', '/api/screens/takeover', { mode: null, screenIds: ['nope'] })).status, 404);
  assert.equal((await call('PATCH', '/api/screens/bar', { takeover: null })).body.takeover, null);
  assert.equal((await call('GET', '/api/player/bar/manifest')).body.takeover, null);
});

test('screens read a called number out in the caller\'s style', () => {
  const { phrase, NICKNAMES } = require('../public/shared/bingo-calls.js');
  assert.equal(phrase(11, 'en-GB', 'cheeky'), '11. Legs. 11.');
  assert.equal(phrase(88, 'en-GB', 'cheeky'), '88. Two fat ladies. 88.');
  assert.equal(phrase(30, 'en-GB', 'cheeky'), '30. Dirty Gertie. 30.');
  assert.equal(phrase(1, 'en-GB', 'cheeky'), "1. Kelly's eye. 1.");
  for (let n = 1; n <= 90; n++) assert.ok(NICKNAMES[n], `number ${n} has a call`);
  // Clean is the default and swaps out every saucy call.
  assert.equal(phrase(30, 'en-GB'), '30. Burlington Bertie. 30.');
  assert.equal(phrase(69, 'en-GB', 'clean'), '69. Either way up. 69.');
  assert.equal(phrase(11, 'en-GB', 'clean'), '11. Legs. 11.', 'calls that are already clean stay the same');
  for (const n of [10, 28, 30, 33, 40, 43, 44, 63, 69, 76, 88]) assert.notEqual(phrase(n, 'en', 'clean'), phrase(n, 'en', 'cheeky'), `${n} has a clean call`);
  assert.equal(phrase(42, 'fr-FR'), '42. 42.', 'other languages hear the number in their own voice');
});
