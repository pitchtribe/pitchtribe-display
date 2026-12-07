'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../lib/app');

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
