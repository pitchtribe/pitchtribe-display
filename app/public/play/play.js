'use strict';
/* Bingo on a player's phone: join with a first name, get a 90-ball card, see
   numbers marked as they are called, and claim a line or a full house.

   The token from /api/play/join lives in localStorage, so a refresh (or the
   phone locking) keeps the same card. When a new game starts the server drops
   every card; /api/play/me then answers 401 and the page offers to join again
   with the name already filled in. */
(() => {
  const STORE = 'pt-play';
  const KIND = { line: 'Line', 'two-lines': 'Two lines', house: 'Full house' };
  const $ = (id) => document.getElementById(id);

  let saved = read(STORE) || {};
  let me = null; // { name, card, claims } — this phone's own, from /api/play/me
  let round = null;
  let game = { called: [], current: null };
  let winners = [];
  let stage = 'line';
  function stageButtons() {
    for (const button of document.querySelectorAll('.claim button')) button.disabled = button.dataset.kind !== stage;
  }
  let cells = new Map(); // number -> button
  let shown = new Set(); // numbers marked last time we drew, to spot new ones

  function read(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
  function write(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } }

  async function request(method, url, body) {
    const response = await fetch(url, {
      method,
      cache: 'no-store',
      headers: { ...(saved.token ? { authorization: `Bearer ${saved.token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try { data = await response.json(); } catch { /* empty body */ }
    return { status: response.status, data };
  }

  // ---------------------------------------------------------------- join
  function showJoin(note) {
    me = null;
    $('play').hidden = true;
    $('join').hidden = false;
    $('who').textContent = '';
    $('join-note').hidden = !note;
    $('join-note').textContent = note || '';
    if (saved.name && !$('name').value) $('name').value = saved.name;
  }

  $('join').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('join').querySelector('button');
    const name = $('name').value.trim();
    $('join-error').textContent = '';
    if (!name) { $('join-error').textContent = 'Type a first name or nickname'; return; }
    button.disabled = true;
    try {
      delete saved.token;
      const { status, data } = await request('POST', '/api/play/join', { name });
      if (status !== 201) { $('join-error').textContent = data.error || 'Could not join — try again'; return; }
      saved = { token: data.token, name: data.me.name };
      write(STORE, saved);
      apply(data);
    } catch {
      $('join-error').textContent = 'No connection to the club screen — check you are on the club Wi-Fi';
    } finally {
      button.disabled = false;
    }
  });

  // ---------------------------------------------------------------- play
  async function refresh() {
    if (!saved.token) return showJoin();
    try {
      const { status, data } = await request('GET', '/api/play/me');
      offline(false);
      if (status === 401) {
        delete saved.token;
        write(STORE, saved);
        return showJoin('A new game has started. Join again for a new card.');
      }
      if (status === 200) apply(data);
    } catch {
      offline(true);
    }
  }

  function apply(data) {
    const fresh = !me || data.round !== round;
    me = data.me;
    round = data.round;
    if (fresh) {
      drawCard();
      shown = new Set();
    }
    $('join').hidden = true;
    $('play').hidden = false;
    $('who').textContent = me.name;
    update(data);
  }

  function drawCard() {
    const grid = $('card');
    cells = new Map();
    grid.replaceChildren();
    for (const row of me.card) {
      for (const n of row) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = n === null ? 'cell blank' : 'cell';
        if (n === null) { cell.disabled = true; cell.setAttribute('aria-hidden', 'true'); } else {
          cell.textContent = String(n);
          cell.addEventListener('click', () => toggleMark(n));
          cells.set(n, cell);
        }
        grid.append(cell);
      }
    }
  }

  // Marks: the called numbers when auto-mark is on (the default), otherwise
  // the player's own taps, kept per game so a refresh keeps them.
  const auto = () => read('pt-play-auto') !== false;
  function handMarks() {
    const m = read('pt-play-marks');
    return new Set(m && m.round === round && Array.isArray(m.numbers) ? m.numbers : []);
  }
  function toggleMark(n) {
    if (auto()) return;
    const marks = handMarks();
    if (!marks.delete(n)) marks.add(n);
    write('pt-play-marks', { round, numbers: [...marks] });
    paint();
  }
  $('auto').addEventListener('change', (event) => {
    write('pt-play-auto', event.target.checked);
    // Switching to marking by hand starts from what is marked now.
    if (!event.target.checked) write('pt-play-marks', { round, numbers: [...cells.keys()].filter((n) => game.called.includes(n)) });
    paint();
  });

  function paint() {
    if (!me) return;
    $('auto').checked = auto();
    const called = new Set(game.called);
    const marks = auto() ? called : handMarks();
    for (const [n, cell] of cells) {
      const on = marks.has(n);
      cell.classList.toggle('marked', on);
      cell.setAttribute('aria-pressed', String(on));
      cell.setAttribute('aria-label', on ? `${n}, marked` : String(n));
      if (on && shown.size && !shown.has(n)) {
        cell.classList.remove('fresh');
        void cell.offsetWidth;
        cell.classList.add('fresh');
        if (auto() && navigator.vibrate) navigator.vibrate(80);
      }
    }
    shown = new Set([...cells.keys()].filter((n) => marks.has(n)));
    if (!shown.size) shown = new Set([0]); // "we have looked" even with nothing marked yet
  }

  function update(data) {
    if (data.stage) stage = data.stage;
    $('stage').textContent = stage === 'complete' ? 'Game finished — full house won' : `Playing for: ${KIND[stage]}`;
    stageButtons();
    if (data.game && Array.isArray(data.game.called)) game = data.game;
    if (Array.isArray(data.winners)) winners = data.winners;
    $('current').textContent = game.current || '–';
    $('count').textContent = `${game.called.length} of 90 called`;
    $('winners').textContent = winners.length ? `Winners: ${winners.map((w) => `${w.name} (${KIND[w.kind] || w.kind})`).join(', ')}` : '';
    paint();
    showClaim();
  }

  // ---------------------------------------------------------------- claims
  function showClaim() {
    const status = $('status');
    const last = me && me.claims.at(-1);
    status.className = 'status';
    if (!last) { status.textContent = ''; return; }
    if (last.status === 'pending') status.textContent = `${KIND[last.kind]} claimed — the caller is checking your card`;
    else if (last.status === 'accepted') { status.textContent = `You won: ${KIND[last.kind]}!`; status.classList.add('won'); }
    else { status.textContent = 'Not this time — keep playing'; status.classList.add('no'); }
  }

  for (const button of document.querySelectorAll('.claim button')) {
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const { status, data } = await request('POST', '/api/play/claim', { kind: button.dataset.kind });
        if (status === 401) return refresh();
        if (status !== 201) { $('status').textContent = data.error || 'Could not send that — try again'; return; }
        await refresh();
      } catch {
        $('status').textContent = 'No connection — try again';
      } finally {
        setTimeout(stageButtons, 3000);
      }
    });
  }

  // ---------------------------------------------------------------- live
  // The stream carries only the shared game. This phone's own card and claims
  // come from /api/play/me, fetched when something here may have changed.
  function onState(data) {
    offline(false);
    const winnersChanged = JSON.stringify(data.winners) !== JSON.stringify(winners);
    if (me && (data.round !== round || winnersChanged || me.claims.some((c) => c.status === 'pending'))) refresh();
    else if (!me && saved.token && data.round !== round) refresh();
    update(data);
  }

  let es = null;
  function offline(on) { $('offline').hidden = !on; }
  function listen() {
    if (!('EventSource' in window)) return;
    es = new EventSource('/api/play/events');
    es.addEventListener('bingo', (event) => onState(JSON.parse(event.data || '{}')));
    es.addEventListener('open', () => offline(false));
    es.addEventListener('error', () => offline(true));
  }
  // No stream (an old browser, or one that has given up): ask now and then.
  setInterval(() => { if ((!es || es.readyState !== 1) && saved.token) refresh(); }, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && saved.token) refresh(); });

  refresh();
  listen();
})();
