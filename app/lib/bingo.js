'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const { createRoom, mountPlayRoutes } = require('./play');
const qr = require('./qr');

const emptyGame = () => ({ called: [], current: null });
const bingo = (store) => store.data.bingo || { events: [], game: emptyGame() };
// Screens read each called number out loud unless a club turns it off.
const voiceOn = (store) => bingo(store).voice !== false;
// Family-friendly calls unless a club picks the cheeky ones (adults-only bars).
const callStyle = (store) => bingo(store).calls === 'cheeky' ? 'cheeky' : 'clean';
const publicGame = (store) => bingo(store).game;
const isValidDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';

/* 90-ball tickets, the UK kind: 3 rows by 9 columns, 5 numbers in every row,
   15 in all. Column 1 holds 1-9, column 2 10-19 … column 9 80-90; every column
   has one to three numbers, in order down the column. A ticket is its rows,
   with null for a blank square. */
const COLUMNS = Array.from({ length: 9 }, (_, c) => (c === 0 ? [1, 9] : c === 8 ? [80, 90] : [c * 10, c * 10 + 9]));

function dealTicket(random = crypto.randomInt) {
  const shuffle = (list) => {
    for (let i = list.length - 1; i > 0; i--) { const j = random(i + 1); [list[i], list[j]] = [list[j], list[i]]; }
    return list;
  };
  for (;;) {
    const counts = new Array(9).fill(1);
    for (let extra = 6; extra > 0;) { const c = random(9); if (counts[c] < 3) { counts[c] += 1; extra -= 1; } }
    const rows = [0, 1, 2].map(() => new Array(9).fill(null));
    const room = [5, 5, 5];
    // Fullest columns first, each into the rows with the most space left (ties
    // at random). That always fits five a row; the check below is belt and braces.
    const order = shuffle([...Array(9).keys()]).sort((a, b) => counts[b] - counts[a]);
    for (const c of order) {
      const into = shuffle([0, 1, 2]).sort((a, b) => room[b] - room[a]).slice(0, counts[c]).sort();
      const [lo, hi] = COLUMNS[c];
      const numbers = shuffle(Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)).slice(0, counts[c]).sort((a, b) => a - b);
      into.forEach((r, i) => { rows[r][c] = numbers[i]; room[r] -= 1; });
    }
    if (room.every((n) => n === 0)) return rows;
  }
}

const ticketNumbers = (rows) => rows.flat().filter((n) => n !== null).sort((a, b) => a - b);

/** A ticket nobody else in this game holds. */
function dealUnique(existing, random) {
  const taken = new Set(existing.map((rows) => ticketNumbers(rows).join(',')));
  for (let i = 0; i < 1000; i++) {
    const rows = dealTicket(random);
    if (!taken.has(ticketNumbers(rows).join(','))) return rows;
  }
  throw new Error('Could not deal a unique ticket');
}

const CLAIMS = ['line', 'two-lines', 'house'];

/** Does the ticket hold up against the numbers called so far? */
function checkClaim(rows, kind, called) {
  const done = new Set(called);
  const missing = rows.map((row) => row.filter((n) => n !== null && !done.has(n)));
  if (kind === 'line' || kind === 'two-lines') {
    const best = missing.sort((a, b) => a.length - b.length).slice(0, kind === 'line' ? 1 : 2).flat();
    return { ok: best.length === 0, missing: best };
  }
  const all = missing.flat().sort((a, b) => a - b);
  return { ok: all.length === 0, missing: all };
}

const JOIN_URL_MAX = 200;
function cleanJoinUrl(value) {
  if (value === '' || value === null) return '';
  if (typeof value !== 'string' || value.length > JOIN_URL_MAX) return null;
  let url;
  try { url = new URL(value.trim()); } catch { return null; }
  // Only an address for the phone to open. Never Wi-Fi details, never a login.
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > JOIN_URL_MAX) return null;
  return url.href;
}

function mountBingo({ app, api, store, hub, playHub, dataDir, joinUrl: defaultJoinUrl, dealRandom }) {
  const joinUrl = () => bingo(store).joinUrl || defaultJoinUrl();
  const room = createRoom({
    file: path.join(dataDir, 'play.json'),
    kinds: CLAIMS,
    stages: CLAIMS,
    deal: (existing) => dealUnique(existing, dealRandom),
    check: (rows, kind) => checkClaim(rows, kind, publicGame(store).called),
  });
  // What a screen in Bingo mode needs: the game, how to read it out, and the
  // phone players — where to join, how many there are, claims and winners.
  const screenBingo = () => ({
    game: publicGame(store), voice: voiceOn(store), calls: callStyle(store),
    play: { url: joinUrl(), ...room.summary() },
  });
  const phones = mountPlayRoutes({ app, room, hub: playHub, view: () => ({ game: publicGame(store) }), joinUrl, qrSvg: qr.svg });
  const pushScreens = () => {
    for (const screen of store.data.screens) {
      if (screen.takeover?.mode === 'bingo') hub.send(screen.id, 'bingo', screenBingo());
    }
  };
  const push = () => { pushScreens(); phones.push(); };
  // A burst of joins is one push a quarter of a second later, not one each.
  let pending = null;
  room.onChange(() => { pending ||= setTimeout(() => { pending = null; push(); }, 250); });

  // This read-only endpoint is for a club screen on the LAN. It exposes no
  // dashboard session, event editor, or unpublished calendar details.
  app.get('/api/bingo/game', (_req, res) => res.set('Cache-Control', 'no-store').json(publicGame(store)));

  api.get('/bingo', (_req, res) => res.set('Cache-Control', 'no-store').json({
    ...bingo(store), voice: voiceOn(store), calls: callStyle(store),
    play: { url: joinUrl(), customUrl: bingo(store).joinUrl || '', ...room.admin() },
  }));
  api.put('/bingo/join-url', (req, res) => {
    const url = cleanJoinUrl(req.body?.url ?? '');
    if (url === null) return res.status(400).json({ error: 'Use a web address starting http:// or https://, or leave it empty' });
    store.mutate((data) => { data.bingo = { ...bingo(store), joinUrl: url }; });
    pushScreens();
    res.json({ url: joinUrl(), customUrl: url });
  });
  api.post('/bingo/claims/:id', (req, res) => {
    const decision = { accept: 'accepted', reject: 'rejected' }[req.body?.decision];
    const claim = decision && room.decide(req.params.id, decision);
    if (!claim) return res.status(400).json({ error: 'Claim is stale, already decided, or does not match the called numbers and current prize' });
    res.json({ claim: { id: claim.id, status: claim.status } });
  });
  api.delete('/bingo/players/:id', (req, res) => {
    if (!room.remove(req.params.id)) return res.status(404).json({ error: 'Player not found' });
    res.json({ ok: true });
  });
  api.put('/bingo/voice', (req, res) => {
    if (typeof req.body?.voice !== 'boolean') return res.status(400).json({ error: 'Voice must be on or off' });
    const voice = req.body.voice;
    store.mutate((data) => { data.bingo = { ...bingo(store), voice }; });
    res.json({ voice });
  });
  api.put('/bingo/calls', (req, res) => {
    const calls = req.body?.calls;
    if (!['clean', 'cheeky'].includes(calls)) return res.status(400).json({ error: 'Calls must be clean or cheeky' });
    store.mutate((data) => { data.bingo = { ...bingo(store), calls }; });
    res.json({ calls });
  });
  api.put('/bingo/events', (req, res) => {
    const input = req.body?.events;
    if (!Array.isArray(input) || input.length > 100) return res.status(400).json({ error: 'Provide up to 100 events' });
    if (input.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) return res.status(400).json({ error: 'Invalid event' });
    const events = input.map((item) => ({
      id: text(item.id, 80) || crypto.randomUUID(),
      date: text(item.date, 10),
      start: text(item.start, 5),
      end: text(item.end, 5),
      title: text(item.title, 120),
      venue: text(item.venue, 160),
      details: text(item.details, 500),
      confirmed: item.confirmed === true,
    }));
    if (events.some((e) => !isValidDate(e.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(e.start) ||
      (e.end && !/^([01]\d|2[0-3]):[0-5]\d$/.test(e.end)) || !e.title || !e.venue) ||
      new Set(events.map((e) => e.id)).size !== events.length) return res.status(400).json({ error: 'Each event needs a unique id, date, start time, title and venue' });
    store.mutate((data) => { data.bingo = { ...bingo(store), events }; });
    res.json({ events });
  });
  api.get('/bingo/calendar-export', (_req, res) => {
    const events = bingo(store).events.filter((event) => event.confirmed).sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));
    res.set('Cache-Control', 'no-store').set('Content-Disposition', 'attachment; filename="events.json"').json({ version: 1, events });
  });
  api.post('/bingo/game', (req, res) => {
    const action = req.body?.action;
    const old = publicGame(store);
    let game;
    if (action !== 'reset' && room.stage === 'complete') return res.status(409).json({ error: 'Game finished — start a new game' });
    if (action === 'reset') {
      game = emptyGame();
      room.reset(); // new game, new cards: see lib/play.js
    }
    else if (action === 'undo') {
      const called = old.called.slice(0, -1);
      game = { called, current: called.at(-1) || null };
    } else if (action === 'call') {
      const number = Number(req.body?.number);
      if (!Number.isInteger(number) || number < 1 || number > 90 || old.called.includes(number)) return res.status(400).json({ error: 'Choose an uncalled number from 1 to 90' });
      game = { called: [...old.called, number], current: number };
    } else return res.status(400).json({ error: 'Unknown Bingo action' });
    store.mutate((data) => { data.bingo = { ...bingo(store), game }; });
    // Push the number straight to screens showing Bingo so it appears (and is
    // read out) at once, without waiting for a manifest refetch — and to the
    // phones, which mark it on their cards.
    push();
    res.json(game);
  });

  return { screenBingo, close: () => { clearTimeout(pending); room.close(); } };
}

module.exports = { mountBingo, publicGame, dealTicket, checkClaim, cleanJoinUrl };
