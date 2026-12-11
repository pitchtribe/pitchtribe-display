'use strict';

const crypto = require('node:crypto');

const emptyGame = () => ({ called: [], current: null });
const bingo = (store) => store.data.bingo || { events: [], game: emptyGame() };
// Screens read each called number out loud unless a club turns it off.
const voiceOn = (store) => bingo(store).voice !== false;
// Family-friendly calls unless a club picks the cheeky ones (adults-only bars).
const callStyle = (store) => bingo(store).calls === 'cheeky' ? 'cheeky' : 'clean';
// What a screen in Bingo mode needs: the game and how to read it out.
const screenBingo = (store) => ({ game: publicGame(store), voice: voiceOn(store), calls: callStyle(store) });
const publicGame = (store) => bingo(store).game;
const isValidDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';

function mountBingo({ app, api, store, hub }) {
  // This read-only endpoint is for a club screen on the LAN. It exposes no
  // dashboard session, event editor, or unpublished calendar details.
  app.get('/api/bingo/game', (_req, res) => res.set('Cache-Control', 'no-store').json(publicGame(store)));

  api.get('/bingo', (_req, res) => res.json({ ...bingo(store), voice: voiceOn(store), calls: callStyle(store) }));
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
    if (action === 'reset') game = emptyGame();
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
    // read out) at once, without waiting for a manifest refetch.
    for (const screen of store.data.screens) {
      if (screen.takeover?.mode === 'bingo') hub.send(screen.id, 'bingo', screenBingo(store));
    }
    res.json(game);
  });
}

module.exports = { mountBingo, publicGame, screenBingo };
