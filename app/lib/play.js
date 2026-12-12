'use strict';
/* Players on their own phones: scan the QR on the club screen, give a first
   name, play. Bingo uses it now; the quiz can reuse it later, because nothing
   here knows what a card is. A game hands in `deal` (what a new player gets)
   and `check` (does this claim hold up), and the room does the rest: join,
   a token per phone, claims, and the admin's decision on each.

   What a phone can reach is deliberately small — the routes under /api/play/
   below. A guest on the club Wi-Fi cannot reach the app port at all; the guest
   portal forwards exactly /play/ and /api/play/ to it (deploy/portal), so keep
   every player route under those two prefixes.

   - No account, no email, no cookie. The phone keeps a random token in
     localStorage and sends it as `Authorization: Bearer`. Only its SHA-256 is
     kept here, so play.json (and a backup of it) cannot be replayed.
   - A phone sees its own card and claims, the game everyone can see on the TV,
     the number of players and the winners' first names. Never another
     player's card, token or id, and nothing from the dashboard.
   - Join and claim are rate-limited per address and capped per game.
   - A new game drops every player: cards are dealt for one game, and an old
     card on a new game would be a free win. The phone notices (its token stops
     working) and offers to join again under the same name. */

const crypto = require('node:crypto');
const fs = require('node:fs');

const MAX_PLAYERS = 500;
const MAX_NAME = 20;
const MAX_CLAIMS = 200;

/** A fixed-window counter per key: at most `max` hits in `windowMs`. */
class RateLimiter {
  constructor({ max, windowMs, now = () => Date.now() }) {
    Object.assign(this, { max, windowMs, now, hits: new Map() });
  }
  /** Count a hit; false if the key is over its limit (and the hit is not counted). */
  hit(key) {
    const t = this.now();
    if (this.hits.size > 5000) for (const [k, rec] of this.hits) if (t - rec.first > this.windowMs) this.hits.delete(k);
    const rec = this.hits.get(key);
    if (!rec || t - rec.first > this.windowMs) { this.hits.set(key, { first: t, count: 1 }); return true; }
    if (rec.count >= this.max) return false;
    rec.count += 1;
    return true;
  }
  retryAfter(key) {
    const rec = this.hits.get(key);
    return rec ? Math.max(1, Math.ceil((rec.first + this.windowMs - this.now()) / 1000)) : 1;
  }
}

/** The phone's address. Behind the guest portal every request arrives from
    127.0.0.1, so the portal's X-Forwarded-For is believed — but only from
    loopback, where nobody else can send it. On the staff LAN a phone talks to
    the app port itself and its own header is ignored. */
function clientIp(req) {
  const peer = req.socket?.remoteAddress || '';
  const loopback = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
  const forwarded = String(req.get('x-forwarded-for') || '').split(',').map((s) => s.trim()).filter(Boolean);
  return loopback && forwarded.length ? forwarded.at(-1) : req.ip;
}

/** A first name or nickname: printable, single spaces, at most 20 characters. */
function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFC').replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, MAX_NAME).trim();
}

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const newId = () => crypto.randomBytes(6).toString('base64url');

function createRoom({ file, deal, check, kinds, stages = null, maxPlayers = MAX_PLAYERS, now = () => Date.now(), log = console.error }) {
  let state = { round: newId(), players: [], claims: [] };
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved && typeof saved.round === 'string' && Array.isArray(saved.players) && Array.isArray(saved.claims)) state = saved;
  } catch { /* first run, or nothing worth keeping */ }
  const listeners = new Set();
  let saveTimer = null;

  function save() {
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(state), { mode: 0o600 });
      fs.renameSync(`${file}.tmp`, file);
      return true;
    } catch (err) { log('[play] could not save the players:', err.message); return false; }
  }
  // Coalesced: forty phones joining in the same minute is one write a second,
  // not forty, and one push to the screens rather than forty.
  function changed() {
    if (!saveTimer) { saveTimer = setTimeout(save, 1000); saveTimer.unref?.(); }
    for (const fn of listeners) fn();
  }

  const player = (id) => state.players.find((p) => p.id === id) || null;
  const winners = () => state.claims.filter((c) => c.status === 'accepted')
    .map((c) => ({ name: player(c.playerId)?.name || c.name, kind: c.kind }));

  // Derived from the same durable claim records: accepting a winner and
  // advancing the stage cannot diverge. Route handlers run synchronously.
  const stage = () => stages ? (stages.find((kind) => !state.claims.some((c) => c.kind === kind && c.status === 'accepted')) || 'complete') : null;

  return {
    get stage() { return stage(); },
    get round() { return state.round; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    join(name) {
      if (state.players.length >= maxPlayers) return null;
      const token = crypto.randomBytes(24).toString('base64url');
      const card = deal(state.players.map((p) => p.card));
      const p = { id: newId(), tokenHash: hashToken(token), name, card, joinedAt: new Date(now()).toISOString() };
      state.players.push(p);
      changed();
      return { token, player: p };
    },

    byToken(token) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
      const h = Buffer.from(hashToken(token));
      return state.players.find((p) => crypto.timingSafeEqual(Buffer.from(p.tokenHash), h)) || null;
    },

    /** One open claim of each kind per player: pressing twice is not two claims. */
    claim(p, kind) {
      if (!kinds.includes(kind) || (stages && kind !== stage())) return null;
      const open = state.claims.find((c) => c.playerId === p.id && c.kind === kind && c.status === 'pending');
      if (open) return open;
      if (state.claims.length >= MAX_CLAIMS) return null;
      const c = { id: newId(), playerId: p.id, name: p.name, kind, status: 'pending', at: new Date(now()).toISOString() };
      state.claims.push(c);
      changed();
      return c;
    },

    decide(claimId, decision) {
      const c = state.claims.find((x) => x.id === claimId);
      if (!c || c.status !== 'pending' || !['accepted', 'rejected'].includes(decision)) return null;
      if (stages && c.kind !== stage()) return null;
      const p = player(c.playerId);
      if (decision === 'accepted' && (!p || !check(p.card, c.kind).ok)) return null;
      const before = structuredClone(state);
      c.status = decision;
      c.decidedAt = new Date(now()).toISOString();
      if (stages && decision === 'accepted') {
        for (const other of state.claims) {
          if (other.status === 'pending' && other.kind === c.kind) {
            other.status = 'rejected';
            other.decidedAt = c.decidedAt;
          }
        }
        if (!save()) { state = before; return null; }
      }
      changed();
      return c;
    },

    remove(playerId) {
      const before = state.players.length;
      state.players = state.players.filter((p) => p.id !== playerId);
      state.claims = state.claims.filter((c) => c.playerId !== playerId || c.status === 'accepted');
      if (state.players.length !== before) changed();
      return state.players.length !== before;
    },

    /** A new game: every card and claim goes, and every phone has to join again. */
    reset() {
      state = { round: newId(), players: [], claims: [] };
      save();
      changed();
    },

    /** What the TV and every phone may see. */
    summary() {
      return {
        round: state.round,
        stage: stage(),
        players: state.players.length,
        claims: state.claims.filter((c) => c.status === 'pending').map((c) => ({ name: c.name, kind: c.kind })),
        winners: winners(),
      };
    },

    /** What one phone may see: its own card and claims, nobody else's. */
    mine(p) {
      return {
        name: p.name,
        card: p.card,
        claims: state.claims.filter((c) => c.playerId === p.id).map(({ id, kind, status }) => ({ id, kind, status })),
      };
    },

    /** The dashboard's view: everyone, and each claim with the server's check. */
    admin() {
      return {
        round: state.round,
        stage: stage(),
        players: state.players.map(({ id, name, joinedAt }) => ({ id, name, joinedAt })),
        claims: state.claims.map((c) => {
          const p = player(c.playerId);
          return { ...c, card: p?.card || null, check: p ? check(p.card, c.kind) : null };
        }),
      };
    },

    close() { if (saveTimer) save(); },
  };
}

/** The phone API. `view()` is the game as the TV shows it. */
function mountPlayRoutes({ app, room, hub, view, joinUrl, qrSvg, limits = {} }) {
  const joins = new RateLimiter({ max: limits.joins ?? 6, windowMs: 10 * 60 * 1000 });
  const claims = new RateLimiter({ max: limits.claims ?? 10, windowMs: 5 * 60 * 1000 });
  const tooMany = (res, limiter, key) =>
    res.set('Retry-After', String(limiter.retryAfter(key))).status(429).json({ error: 'Too many tries — wait a few minutes and try again' });
  const bearer = (req) => String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const state = () => ({ ...view(), ...room.summary() });

  app.use('/api/play', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  app.get('/api/play/state', (_req, res) => res.json(state()));

  app.post('/api/play/join', (req, res) => {
    const ip = clientIp(req);
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json({ error: 'Type a first name or nickname' });
    if (!joins.hit(ip)) return tooMany(res, joins, ip);
    const joined = room.join(name);
    if (!joined) return res.status(409).json({ error: 'This game is full' });
    res.status(201).json({ token: joined.token, me: room.mine(joined.player), ...state() });
  });

  app.get('/api/play/me', (req, res) => {
    const p = room.byToken(bearer(req));
    if (!p) return res.status(401).json({ error: 'A new game has started — join again for a new card', code: 'JOIN_AGAIN' });
    res.json({ me: room.mine(p), ...state() });
  });

  app.post('/api/play/claim', (req, res) => {
    const p = room.byToken(bearer(req));
    if (!p) return res.status(401).json({ error: 'A new game has started — join again for a new card', code: 'JOIN_AGAIN' });
    const ip = clientIp(req);
    if (!claims.hit(`player:${p.id}`) || !claims.hit(`ip:${ip}`)) return tooMany(res, claims, `player:${p.id}`);
    const c = room.claim(p, req.body?.kind);
    if (!c) return res.status(400).json({ error: 'That is not something you can claim' });
    res.status(201).json({ claim: { id: c.id, kind: c.kind, status: c.status } });
  });

  // No token: EventSource cannot send one, and a token in a URL ends up in
  // logs. The stream only says the game moved; the phone fetches /me for itself.
  app.get('/api/play/events', (req, res) => {
    const client = hub.add(req, res, 'play', clientIp(req));
    if (client) hub.write(client, 'bingo', state());
  });

  app.get('/api/play/qr.svg', (_req, res) => res.type('image/svg+xml').send(qrSvg(joinUrl())));

  app.use('/api/play', (_req, res) => res.status(404).json({ error: 'Not found' }));

  return { push: () => hub.broadcast('bingo', state()) };
}

module.exports = { createRoom, mountPlayRoutes, RateLimiter, clientIp, cleanName };
