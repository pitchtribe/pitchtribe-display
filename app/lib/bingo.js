'use strict';

const crypto = require('node:crypto');

const emptyGame = () => ({ called: [], current: null });
const bingo = (store) => store.data.bingo || { events: [], game: emptyGame() };
const publicGame = (store) => bingo(store).game;
const isValidDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';

function mountBingo({ app, api, store }) {
  // This read-only endpoint is for a club screen on the LAN. It exposes no
  // dashboard session, event editor, or unpublished calendar details.
  app.get('/api/bingo/game', (_req, res) => res.set('Cache-Control', 'no-store').json(publicGame(store)));

  api.get('/bingo', (_req, res) => res.json(bingo(store)));
  api.put('/bingo/events', (req, res) => {
    if (!Array.isArray(req.body.events) || req.body.events.length > 100) return res.status(400).json({ error: 'Provide up to 100 events' });
    if (req.body.events.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) return res.status(400).json({ error: 'Invalid event' });
    const events = req.body.events.map((item) => ({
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
    const action = req.body.action;
    const old = publicGame(store);
    let game;
    if (action === 'reset') game = emptyGame();
    else if (action === 'undo') {
      const called = old.called.slice(0, -1);
      game = { called, current: called.at(-1) || null };
    } else if (action === 'call') {
      const number = Number(req.body.number);
      if (!Number.isInteger(number) || number < 1 || number > 90 || old.called.includes(number)) return res.status(400).json({ error: 'Choose an uncalled number from 1 to 90' });
      game = { called: [...old.called, number], current: number };
    } else return res.status(400).json({ error: 'Unknown Bingo action' });
    store.mutate((data) => { data.bingo = { ...bingo(store), game }; });
    res.json(game);
  });
}

module.exports = { mountBingo };
