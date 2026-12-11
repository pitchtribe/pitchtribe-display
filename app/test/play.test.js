'use strict';
/* Bingo on players' phones: /play/ and /api/play/ (lib/play.js, lib/bingo.js). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../lib/app');
const { dealTicket, checkClaim, cleanJoinUrl } = require('../lib/bingo');
const { createRoom, RateLimiter, cleanName } = require('../lib/play');
const qr = require('../lib/qr');

const numbersOf = (rows) => rows.flat().filter((n) => n !== null);

function assertTicket(rows) {
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.equal(row.length, 9);
    assert.equal(row.filter((n) => n !== null).length, 5, 'five numbers in every row');
  }
  const all = numbersOf(rows);
  assert.equal(all.length, 15);
  assert.equal(new Set(all).size, 15);
  for (let c = 0; c < 9; c++) {
    const [lo, hi] = c === 0 ? [1, 9] : c === 8 ? [80, 90] : [c * 10, c * 10 + 9];
    const column = rows.map((row) => row[c]).filter((n) => n !== null);
    assert.ok(column.length >= 1 && column.length <= 3, 'one to three numbers a column');
    for (const n of column) assert.ok(Number.isInteger(n) && n >= lo && n <= hi, `${n} in column ${c + 1}`);
    assert.deepEqual(column, [...column].sort((a, b) => a - b), 'in order down the column');
  }
}

test('every dealt ticket is a valid 90-ball ticket', () => {
  for (let i = 0; i < 3000; i++) assertTicket(dealTicket());
});

test('a claim holds only when the numbers have been called', () => {
  const rows = [
    [1, null, 20, null, 40, null, 60, null, 80],
    [null, 11, null, 31, null, 51, null, 71, 85],
    [5, 15, null, 35, null, 55, null, 75, null],
  ];
  assert.deepEqual(checkClaim(rows, 'line', []), { ok: false, missing: [1, 20, 40, 60, 80] });
  assert.deepEqual(checkClaim(rows, 'line', [11, 31, 51, 71, 85, 2]), { ok: true, missing: [] });
  assert.equal(checkClaim(rows, 'house', [11, 31, 51, 71, 85]).ok, false);
  assert.deepEqual(checkClaim(rows, 'house', numbersOf(rows)), { ok: true, missing: [] });
});

test('names, join addresses and the limiter', () => {
  assert.equal(cleanName('  Sam\u0000‮  the\n\tman  '), 'Sam the man');
  assert.equal(cleanName('x'.repeat(50)).length, 20);
  assert.equal(cleanName(42), '');
  assert.equal(cleanJoinUrl('http://10.42.0.1/play/'), 'http://10.42.0.1/play/');
  assert.equal(cleanJoinUrl(''), '');
  for (const bad of ['javascript:alert(1)', 'WIFI:S:Club;T:WPA;P:secret;;', 'http://user:pass@10.42.0.1/play/', 'not a url', 'http://x/'.padEnd(300, 'a'), `http://x/${'é'.repeat(50)}`]) {
    assert.equal(cleanJoinUrl(bad), null, bad);
  }
  let t = 0;
  const limiter = new RateLimiter({ max: 2, windowMs: 1000, now: () => t });
  assert.equal(limiter.hit('a'), true);
  assert.equal(limiter.hit('a'), true);
  assert.equal(limiter.hit('a'), false);
  assert.equal(limiter.hit('b'), true);
  t = 1001;
  assert.equal(limiter.hit('a'), true);
});

test('a room is capped, deals each player a different card, and keeps no token', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pitchtribe-play-room-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'play.json');
  let dealt = 0;
  const room = createRoom({ file, kinds: ['line'], maxPlayers: 2, check: () => ({ ok: true }), deal: (existing) => { dealt = existing.length; return [[dealt]]; } });
  const a = room.join('A');
  const b = room.join('B');
  assert.equal(dealt, 1, 'the dealer sees the cards already out');
  assert.equal(room.join('C'), null, 'full');
  assert.equal(room.byToken(a.token).name, 'A');
  assert.equal(room.byToken(b.token).name, 'B');
  assert.equal(room.byToken('x'.repeat(32)), null);
  room.close();
  const saved = fs.readFileSync(file, 'utf8');
  assert.ok(!saved.includes(a.token) && !saved.includes(b.token), 'only token hashes are written down');
  assert.equal((fs.statSync(file).mode & 0o777), 0o600);
  // A restart keeps the cards, so phones carry on.
  const again = createRoom({ file, kinds: ['line'], check: () => ({ ok: true }), deal: () => [[0]] });
  assert.equal(again.byToken(a.token).name, 'A');
});

test('QR codes match the reference encoder', () => {
  // SHA-256 of the module grids the `qrcode` npm package (1.5.4) makes for the
  // same text, level M, byte mode and mask. Versions 2, 3, 9 and 10 cover
  // alignment patterns and the version information blocks.
  const crypto = require('node:crypto');
  const cases = [
    ['http://10.42.0.1/play/', 3, 'b3f7b2acf29660abc28c4bbdf1859a2edd03eabcb84cad17b9fa2ebcc7801736'],
    ['http://192.168.1.50:8080/play/', 5, '57785b81cbd990b09fb67808b7ac3fdd5fe2a2bf7ffc6ed5660db9dd5ed7fc10'],
    [`https://example.com/${'x'.repeat(150)}`, 6, '9dca0d20b2c51acd447bb490e5528aaaf63e91361b58dee31cf76f005a1e973d'],
    ['x'.repeat(200), 0, '750d745db4aee09b5c9b697460b281158c0082a31e53c4f09d5f822ae023e10f'],
  ];
  for (const [text, mask, hash] of cases) {
    const bits = qr.encode(text, { mask }).flat().map((dark) => (dark ? '1' : '0')).join('');
    assert.equal(crypto.createHash('sha256').update(bits).digest('hex'), hash, text.slice(0, 30));
  }
  assert.equal(qr.encode('http://10.42.0.1/play/').length, 25, 'a short URL is a version 2 code');
  assert.throws(() => qr.encode('x'.repeat(300)), RangeError);
  assert.match(qr.svg('http://10.42.0.1/play/'), /^<svg [^>]*viewBox="0 0 33 33"/);
});

async function startApp(t, opts = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pitchtribe-play-test-'));
  const context = createApp({ dataDir, sportsFetch: async () => ({ ok: false }), feedsFetch: async () => ({ ok: false }), log: () => {}, ...opts });
  const server = await new Promise((resolve) => { const listener = context.app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const ac = new AbortController();
  t.after(() => { ac.abort(); context.close(); server.closeAllConnections(); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  // The admin: signed in to the dashboard.
  async function admin(method, url, body) {
    const response = await fetch(base + url, { method, headers: {
      ...(cookie ? { cookie } : {}), 'x-pitchtribe': '1', ...(body ? { 'content-type': 'application/json' } : {}),
    }, body: body ? JSON.stringify(body) : undefined });
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return { status: response.status, body: await response.json() };
  }
  // A phone: no cookie, maybe a token, and an address the portal vouches for.
  async function phone(method, url, { body, token, ip = '10.42.0.20' } = {}) {
    const response = await fetch(base + url, { method, headers: {
      'x-forwarded-for': ip, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}),
    }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, headers: response.headers, body: await response.json().catch(() => null) };
  }
  async function stream(url) {
    const res = await fetch(base + url, { signal: ac.signal });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    return async function next(event = 'bingo') {
      for (;;) {
        const match = text.match(new RegExp(`event: ${event}\\ndata: (.*)\\n\\n`));
        if (match) { text = text.slice(match.index + match[0].length); return JSON.parse(match[1]); }
        const { value, done } = await reader.read();
        if (done) throw new Error('stream ended');
        text += decoder.decode(value);
      }
    };
  }
  assert.equal((await admin('POST', '/api/auth/setup', { clubName: 'Club', password: 'correct horseA1!' })).status, 200);
  return { base, admin, phone, stream, dataDir, context };
}

test('phones join, get their own card, follow the game live and claim', async (t) => {
  const { base, admin, phone, stream } = await startApp(t);

  assert.equal((await fetch(`${base}/play/`)).status, 200);
  assert.match(await (await fetch(`${base}/play/play.js`)).text(), /api\/play\/join/);

  assert.equal((await phone('POST', '/api/play/join', { body: { name: '   ' } })).status, 400);
  const sam = await phone('POST', '/api/play/join', { body: { name: 'Sam' } });
  assert.equal(sam.status, 201);
  assert.equal(typeof sam.body.token, 'string');
  assert.equal(sam.body.me.name, 'Sam');
  assertTicket(sam.body.me.card);
  const jo = await phone('POST', '/api/play/join', { body: { name: 'Jo' }, ip: '10.42.0.21' });
  assert.notDeepEqual(numbersOf(jo.body.me.card).sort(), numbersOf(sam.body.me.card).sort(), 'every player has a different card');

  // A refresh: the token brings back the same card.
  const again = await phone('GET', '/api/play/me', { token: sam.body.token });
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.me.card, sam.body.me.card);
  assert.equal(again.body.players, 2);
  assert.equal((await phone('GET', '/api/play/me')).status, 401);
  assert.equal((await phone('GET', '/api/play/me', { token: 'x'.repeat(32) })).body.code, 'JOIN_AGAIN');

  // Live marking: the phone's stream carries each call.
  const next = await stream('/api/play/events');
  assert.deepEqual((await next()).game, { called: [], current: null });
  const row = sam.body.me.card[0].filter((n) => n !== null);
  for (const n of row) {
    await admin('POST', '/api/bingo/game', { action: 'call', number: n });
    const pushed = await next();
    assert.equal(pushed.game.current, n);
  }

  // Claims: the server checks the card; the admin decides.
  assert.equal((await phone('POST', '/api/play/claim', { body: { kind: 'line' } })).status, 401, 'a claim needs a card');
  assert.equal((await phone('POST', '/api/play/claim', { token: sam.body.token, body: { kind: 'jackpot' } })).status, 400);
  const line = await phone('POST', '/api/play/claim', { token: sam.body.token, body: { kind: 'line' } });
  assert.equal(line.status, 201);
  assert.equal(line.body.claim.status, 'pending');
  const twice = await phone('POST', '/api/play/claim', { token: sam.body.token, body: { kind: 'line' } });
  assert.equal(twice.body.claim.id, line.body.claim.id, 'pressing twice is one claim');
  const joHouse = await phone('POST', '/api/play/claim', { token: jo.body.token, body: { kind: 'line' }, ip: '10.42.0.21' });

  let bingo = (await admin('GET', '/api/bingo')).body;
  const samClaim = bingo.play.claims.find((c) => c.id === line.body.claim.id);
  assert.deepEqual(samClaim.check, { ok: true, missing: [] }, 'every number on the line was called');
  const joClaim = bingo.play.claims.find((c) => c.id === joHouse.body.claim.id);
  assert.equal(joClaim.check.ok, false);
  assert.ok(joClaim.check.missing.length > 0);

  // The TV shows the claim, and later the winner.
  let state = (await phone('GET', '/api/play/state')).body;
  assert.deepEqual(state.claims.map((c) => c.name).sort(), ['Jo', 'Sam']);
  assert.equal((await admin('POST', `/api/bingo/claims/${samClaim.id}`, { decision: 'accept' })).status, 200);
  assert.equal((await admin('POST', `/api/bingo/claims/${joClaim.id}`, { decision: 'reject' })).status, 400);
  assert.equal((await admin('POST', `/api/bingo/claims/${joClaim.id}`, { decision: 'maybe' })).status, 400);
  state = (await phone('GET', '/api/play/state')).body;
  assert.deepEqual(state.winners, [{ name: 'Sam', kind: 'line' }]);
  assert.deepEqual(state.claims, []);
  assert.equal((await phone('GET', '/api/play/me', { token: sam.body.token })).body.me.claims[0].status, 'accepted');
  assert.equal((await phone('GET', '/api/play/me', { token: jo.body.token })).body.me.claims[0].status, 'rejected');

  // A new game drops every card: the phones are asked to join again.
  await admin('POST', '/api/bingo/game', { action: 'reset' });
  assert.equal((await phone('GET', '/api/play/me', { token: sam.body.token })).status, 401);
  state = (await phone('GET', '/api/play/state')).body;
  assert.equal(state.players, 0);
  assert.deepEqual(state.winners, []);
  bingo = (await admin('GET', '/api/bingo')).body;
  assert.deepEqual([bingo.play.players, bingo.play.claims], [[], []]);
});

test('the TV gets the join address, player count and claims; the QR holds only the address', async (t) => {
  const { admin, phone, stream } = await startApp(t);
  await admin('GET', '/api/player/bar/manifest');
  await admin('PATCH', '/api/screens/bar', { takeover: 'bingo' });
  let manifest = (await admin('GET', '/api/player/bar/manifest')).body;
  assert.match(manifest.takeover.bingo.play.url, /^http:\/\/.+\/play\/$/);
  assert.equal(manifest.takeover.bingo.play.players, 0);

  const next = await stream('/api/player/bar/events');
  await phone('POST', '/api/play/join', { body: { name: 'Sam' } });
  assert.equal((await next()).play.players, 1, 'a join is pushed to the screen');

  // An admin can set the address; it may not carry a login.
  assert.equal((await admin('PUT', '/api/bingo/join-url', { url: 'http://pi:pw@10.42.0.1/play/' })).status, 400);
  assert.equal((await admin('PUT', '/api/bingo/join-url', { url: 'http://10.42.0.1/play/' })).status, 200);
  manifest = (await admin('GET', '/api/player/bar/manifest')).body;
  assert.equal(manifest.takeover.bingo.play.url, 'http://10.42.0.1/play/');
  const svg = await phone('GET', '/api/play/qr.svg');
  assert.equal(svg.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  assert.equal((await admin('PUT', '/api/bingo/join-url', { url: '' })).status, 200);
  assert.match((await admin('GET', '/api/bingo')).body.play.url, /\/play\/$/);
});

test('the QR image is the join address, nothing more', async (t) => {
  const { base, admin } = await startApp(t);
  await admin('PUT', '/api/bingo/join-url', { url: 'http://10.42.0.1/play/' });
  const text = await (await fetch(`${base}/api/play/qr.svg`)).text();
  assert.equal(text, qr.svg('http://10.42.0.1/play/'));
});

test('/api/play/ shows nothing from the dashboard and no other player\'s card', async (t) => {
  const { admin, phone, dataDir } = await startApp(t);
  await admin('PUT', '/api/bingo/events', { events: [{ date: '2027-01-29', start: '19:45', title: 'Secret social', venue: 'Pavilion', confirmed: false }] });
  const sam = (await phone('POST', '/api/play/join', { body: { name: 'Sam' } })).body;
  const jo = (await phone('POST', '/api/play/join', { body: { name: 'Jo' }, ip: '10.42.0.21' })).body;
  await phone('POST', '/api/play/claim', { token: jo.token, body: { kind: 'house' }, ip: '10.42.0.21' });
  const db = JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));

  const seen = [
    sam,
    (await phone('GET', '/api/play/me', { token: sam.token })).body,
    (await phone('GET', '/api/play/state')).body,
  ];
  for (const body of seen) {
    const text = JSON.stringify(body);
    assert.ok(!text.includes(jo.token), 'no other token');
    assert.ok(!text.includes(JSON.stringify(jo.me.card)), 'no other card');
    assert.ok(!/tokenHash|playerId|"card":.*"card"/.test(text), 'no ids, hashes, or second card');
    for (const secret of [db.settings.sessionSecret, db.settings.adminHash, db.settings.sports.apiToken, 'Secret social']) {
      assert.ok(!text.includes(secret), 'nothing from the dashboard');
    }
  }
  const me = seen[1];
  assert.deepEqual(Object.keys(me).sort(), ['claims', 'game', 'me', 'players', 'round', 'stage', 'winners']);
  assert.deepEqual(Object.keys(me.me).sort(), ['card', 'claims', 'name']);
  assert.deepEqual(Object.keys(seen[2]).sort(), ['claims', 'game', 'players', 'round', 'stage', 'winners']);

  // Only the phone routes are open; the admin side still needs a sign-in, and
  // a player's token is no sign-in.
  for (const [method, url, body] of [
    ['GET', '/api/bingo'], ['POST', '/api/bingo/game', { action: 'call', number: 5 }],
    ['POST', '/api/bingo/claims/x', { decision: 'accept' }], ['DELETE', '/api/bingo/players/x'],
    ['PUT', '/api/bingo/join-url', { url: 'http://evil.example/' }], ['GET', '/api/play/players'], ['GET', '/api/play/cards'],
  ]) {
    const r = await phone(method, url, { token: sam.token, body });
    assert.ok([401, 403, 404].includes(r.status), `${method} ${url} → ${r.status}`);
  }
  assert.equal((await phone('POST', '/api/play/state', { body: {} })).status, 404);
});

test('join and claim are rate-limited per phone address', async (t) => {
  const { phone } = await startApp(t);
  for (let i = 0; i < 6; i++) assert.equal((await phone('POST', '/api/play/join', { body: { name: `P${i}` }, ip: '10.42.0.30' })).status, 201);
  const blocked = await phone('POST', '/api/play/join', { body: { name: 'P7' }, ip: '10.42.0.30' });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.equal((await phone('POST', '/api/play/join', { body: { name: 'Other' }, ip: '10.42.0.31' })).status, 201, 'another phone is not held up');

  const { token } = (await phone('POST', '/api/play/join', { body: { name: 'Claimer' }, ip: '10.42.0.32' })).body;
  let statuses = [];
  for (let i = 0; i < 11; i++) statuses.push((await phone('POST', '/api/play/claim', { token, body: { kind: 'line' }, ip: '10.42.0.32' })).status);
  assert.deepEqual(statuses.slice(0, 10), new Array(10).fill(201));
  assert.equal(statuses[10], 429);
});

test('the address of a LAN phone cannot be faked with X-Forwarded-For', () => {
  const { clientIp } = require('../lib/play');
  const req = (peer, xff) => ({ socket: { remoteAddress: peer }, ip: peer, get: () => xff });
  assert.equal(clientIp(req('127.0.0.1', '10.42.0.9')), '10.42.0.9', 'the portal on this Pi says who it is');
  assert.equal(clientIp(req('192.168.1.40', '10.42.0.9')), '192.168.1.40', 'a phone on the LAN cannot pick its own');
  assert.equal(clientIp(req('127.0.0.1', '')), '127.0.0.1');
});

test('prizes advance atomically through competing claims, finish, persist and reset', async (t) => {
  const { admin, phone, dataDir } = await startApp(t);
  const a = (await phone('POST', '/api/play/join', { body: { name: 'A' } })).body;
  const b = (await phone('POST', '/api/play/join', { body: { name: 'B' } })).body;
  const claim = (p, kind) => phone('POST', '/api/play/claim', { token: p.token, ip: p.me.name === 'A' ? '10.42.0.40' : '10.42.0.41', body: { kind } });
  assert.equal((await claim(a, 'house')).status, 400, 'future stage rejected');
  const early = await claim(a, 'line');
  assert.equal((await admin('POST', `/api/bingo/claims/${early.body.claim.id}`, { decision: 'accept' })).status, 400, 'uncalled numbers cannot win');
  assert.equal((await phone('GET', '/api/play/state')).body.stage, 'line');
  // Call both cards, so every competing claim is valid independently.
  for (const number of new Set([...numbersOf(a.me.card), ...numbersOf(b.me.card)])) {
    assert.equal((await admin('POST', '/api/bingo/game', { action: 'call', number })).status, 200);
  }
  for (const [kind, next] of [['line', 'two-lines'], ['two-lines', 'house'], ['house', 'complete']]) {
    const claims = await Promise.all([claim(a, kind), claim(b, kind)]);
    assert.deepEqual(claims.map((c) => c.status), [201, 201]);
    const decisions = await Promise.all(claims.map((c) => admin('POST', `/api/bingo/claims/${c.body.claim.id}`, { decision: 'accept' })));
    assert.deepEqual(decisions.map((d) => d.status).sort(), [200, 400], 'only one concurrent acceptance');
    assert.equal((await claim(a, kind)).status, 400, 'stale stage rejected');
    const state = (await phone('GET', '/api/play/state')).body;
    assert.equal(state.stage, next);
    assert.equal(state.winners.filter((w) => w.kind === kind).length, 1);
    assert.deepEqual(state.claims, []);
    assert.equal((await admin('GET', '/api/bingo')).body.play.stage, next);
    await admin('GET', '/api/player/bar/manifest');
    await admin('PATCH', '/api/screens/bar', { takeover: 'bingo' });
    assert.equal((await admin('GET', '/api/player/bar/manifest')).body.takeover.bingo.play.stage, next);
    for (const c of claims) assert.equal((await admin('POST', `/api/bingo/claims/${c.body.claim.id}`, { decision: 'reject' })).status, 400, 'decisions immutable');
  }
  assert.equal((await admin('POST', '/api/bingo/game', { action: 'call', number: 90 })).status, 409);
  assert.equal((await admin('POST', '/api/bingo/game', { action: 'undo' })).status, 409);
  const reloaded = createRoom({ file: path.join(dataDir, 'play.json'), kinds: ['line', 'two-lines', 'house'], stages: ['line', 'two-lines', 'house'], check: () => ({ ok: true }), deal: () => [] });
  assert.equal(reloaded.stage, 'complete', 'accepted stages survive a restart immediately');
  assert.equal((await admin('POST', '/api/bingo/game', { action: 'reset' })).status, 200);
  assert.equal((await phone('GET', '/api/play/state')).body.stage, 'line');
  assert.equal((await phone('GET', '/api/play/me', { token: a.token })).status, 401);
});

test('two lines require two complete rows, not any ten numbers', () => {
  const rows = [[1,2,3,4,5], [11,12,13,14,15], [21,22,23,24,25]];
  assert.equal(checkClaim(rows, 'two-lines', [1,2,3,4,5]).ok, false);
  assert.equal(checkClaim(rows, 'two-lines', [1,2,3,4,11,12,13,21,22,23]).ok, false);
  assert.equal(checkClaim(rows, 'two-lines', [...rows[0], ...rows[2]]).ok, true);
});

test('dashboard and health report the same installed package release', async (t) => {
  const { admin, phone } = await startApp(t);
  const expected = require('../package.json').version;
  assert.equal((await admin('GET', '/api/state')).body.version, expected);
  assert.equal((await phone('GET', '/healthz')).body.version, expected);
});

test('release workflow refuses stale package versions before changing tags', () => {
  const { spawnSync } = require('node:child_process');
  const workflow = fs.readFileSync(path.join(__dirname, '../../.github/workflows/release.yml'), 'utf8');
  const script = workflow.split('- name: Check the version\n')[1].split('\n      - name:')[0]
    .replace(/^        run: \|\n/, '').replace(/^          /gm, '');
  const run = (version) => spawnSync('bash', ['-c', script], { cwd: path.join(__dirname, '../..'), env: { ...process.env, VERSION: version }, encoding: 'utf8' });
  assert.equal(run(`v${require('../package.json').version}`).status, 0);
  const mismatch = run('v99.0.0');
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stdout, /::error::app\/package.json/);
  assert.equal(run('main').status, 1);
});

test('a failed durable acceptance leaves the stage and competing claims unchanged', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pitchtribe-prize-save-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'play.json');
  const room = createRoom({ file, kinds: ['line', 'house'], stages: ['line', 'house'], check: () => ({ ok: true }), deal: () => [[1]], log: () => {} });
  t.after(() => room.close());
  const a = room.join('A'), b = room.join('B');
  const first = room.claim(a.player, 'line');
  room.claim(b.player, 'line');
  fs.mkdirSync(`${file}.tmp`); // force the atomic writer to fail
  assert.equal(room.decide(first.id, 'accepted'), null);
  assert.equal(room.stage, 'line');
  assert.equal(room.summary().claims.length, 2);
  assert.deepEqual(room.summary().winners, []);
  fs.rmdirSync(`${file}.tmp`);
  assert.equal(room.decide(first.id, 'accepted').status, 'accepted');
  assert.equal(room.stage, 'house');
});
