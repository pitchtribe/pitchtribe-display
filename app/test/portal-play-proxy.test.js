'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { playerProxy } = require('../lib/portal-play-proxy');
test('proxy isolates paths, replaces peer headers, preserves bearer and streams SSE', async (t) => {
  const seen = [];
  const backend = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: live\n\n');
  });
  await new Promise(r => backend.listen(0, '127.0.0.1', r));
  const app = express();
  app.use(playerProxy({ port: backend.address().port, enabled: () => true }));
  app.use((_req, res) => res.status(404).end());
  const portal = app.listen(0, '127.0.0.1');
  await new Promise(r => portal.on('listening', r));
  t.after(() => { portal.closeAllConnections(); portal.close(); backend.closeAllConnections(); backend.close(); });
  async function get(path) {
    return new Promise((resolve, reject) => {
      const req = http.get({ hostname: '127.0.0.1', port: portal.address().port, path,
        headers: { authorization: 'Bearer test-token', cookie: 'admin=test', 'x-forwarded-for': 'forged' } }, res => {
        res.once('data', chunk => { resolve({ status: res.statusCode, body: String(chunk) }); res.destroy(); });
        res.on('end', () => resolve({ status: res.statusCode }));
      });
      req.on('error', reject);
    });
  }
  assert.equal((await get('/api/play/events')).body, 'data: live\n\n');
  assert.equal(seen[0].headers.authorization, 'Bearer test-token');
  assert.equal(seen[0].headers['x-forwarded-for'], '127.0.0.1');
  assert.equal(seen[0].headers.cookie, undefined);
  for (const route of ['/admin', '/api/admin', '/api/playevil']) assert.equal((await get(route)).status, 404);
  for (const route of ['/play/../admin', '/play/%2e%2e/admin', '/play//admin']) assert.equal((await get(route)).status, 400);
  assert.equal(seen.length, 1);
});

test('the dashboard port must be given, because a guess is a 502 on every phone', () => {
  /* PIT-402, reported from a club: this forwarded to a hard-coded 8080 while
     the dashboard was on 80, so scanning the Bingo QR on guest Wi-Fi returned
     502. The port now comes from the installer (PLAYER_PORT), and a missing or
     nonsense one stops the portal starting rather than being papered over. */
  for (const port of [undefined, null, 0, '80', 70000, -1, NaN, 1.5]) {
    assert.throws(() => playerProxy({ port, enabled: () => true }), /loopback port/,
      `playerProxy accepted ${String(port)} as a dashboard port`);
  }
  assert.doesNotThrow(() => playerProxy({ port: 80, enabled: () => true }));
});

test('a dashboard that is not listening gives the phone a 502, not a hang', async (t) => {
  // The symptom a club sees when the port is wrong, so pin what it looks like:
  // the proxy must answer rather than leave the phone waiting on the timeout.
  const spare = http.createServer(() => {});
  await new Promise(r => spare.listen(0, '127.0.0.1', r));
  const dead = spare.address().port;
  await new Promise(r => spare.close(r)); // a port with certainly nothing on it
  const app = express();
  app.use(playerProxy({ port: dead, enabled: () => true }));
  const portal = app.listen(0, '127.0.0.1');
  await new Promise(r => portal.on('listening', r));
  t.after(() => { portal.closeAllConnections(); portal.close(); });
  const status = await new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port: portal.address().port, path: '/play/' },
      res => { resolve(res.statusCode); res.resume(); });
    req.on('error', reject);
  });
  assert.equal(status, 502);
});
