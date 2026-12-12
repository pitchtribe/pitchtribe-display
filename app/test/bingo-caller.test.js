'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { create, audioPath, languages } = require('../public/shared/bingo-caller');
const { phrase } = require('../public/shared/bingo-calls');
function setup(voices = [{ lang: 'en-GB', localService: true }]) {
  const spoken = [], files = [], reports = [], timers = new Map();
  let tick = 0;
  const synth = { cancel() {}, getVoices: () => voices, speak: u => spoken.push(u) };
  class Audio {
    constructor(src) { this.src = src; files.push(this); }
    play() { return this.failure ? Promise.reject(this.failure) : Promise.resolve(); }
    pause() { this.paused = true; }
    removeAttribute() { this.src = ''; }
    load() {}
  }
  const caller = create({ synth, Utterance: class { constructor(text) { this.text = text; } }, Audio, phrase,
    report: r => reports.push(r), setTimer: (fn, ms) => { timers.set(++tick, { fn, ms }); return tick; }, clearTimer: id => timers.delete(id) });
  return { caller, synth, spoken, files, reports, timers, timeout(ms) { const entry = [...timers].find(([, t]) => t.ms === ms); assert.ok(entry); timers.delete(entry[0]); entry[1].fn(); } };
}
test('local speech preserves phrase and does not also play an audio file', () => {
  const h = setup(); h.caller.call(69, 'en-GB', 'cheeky');
  assert.equal(h.spoken[0].text, phrase(69, 'en-GB', 'cheeky'));
  h.spoken[0].onstart(); h.spoken[0].onend();
  assert.equal(h.files.length, 0); assert.equal(h.timers.size, 0);
});
test('empty, remote-only and wrong-language voices select offline without queuing speech', () => {
  for (const voices of [[], [{ lang: 'en-GB', localService: false }], [{ lang: 'fr', localService: true }]]) {
    const h = setup(voices); h.caller.call(69, 'en-GB', 'clean');
    assert.equal(h.spoken.length, 0); assert.equal(h.files[0].src, '/player/bingo-audio/en/clean/69.wav');
  }
});
test('late voice availability is evaluated on next call, never replays previous call', () => {
  const voices = []; const h = setup(voices); h.caller.call(1, 'en-GB');
  voices.push({ lang: 'en-GB', localService: true }); h.caller.call(2, 'en-GB');
  assert.equal(h.files[0].paused, true); assert.equal(h.spoken.length, 1);
});
test('pre-start error or timeout falls back once and detaches late speech events', () => {
  for (const mode of ['error', 'timeout', 'throw']) {
    const h = setup();
    if (mode === 'throw') h.synth.speak = () => { throw new Error('unavailable'); };
    h.caller.call(11, 'en-GB');
    if (mode === 'error') h.spoken[0].onerror({ error: 'synthesis-failed' });
    if (mode === 'timeout') h.timeout(1500);
    assert.equal(h.files.length, 1);
    if (h.spoken.length) assert.equal(h.spoken[0].onstart, null);
  }
});
test('post-start errors and completion timeout do not repeat a partly spoken call', () => {
  for (const mode of ['error', 'timeout']) {
    const h = setup(); h.caller.call(11, 'en-GB'); h.spoken[0].onstart();
    if (mode === 'error') h.spoken[0].onerror({ error: 'audio-busy' }); else h.timeout(15000);
    assert.equal(h.files.length, 0); assert.equal(h.reports.at(-1).state, 'error');
  }
});
test('new call and stop invalidate stale callbacks and stop existing audio', () => {
  const h = setup(); h.caller.call(1, 'en-GB'); const old = h.spoken[0].onerror;
  h.caller.call(2, 'en-GB', 'clean', true); old({ error: 'canceled' });
  assert.equal(h.files.length, 1); const ended = h.files[0].onended;
  h.caller.stop(); const length = h.reports.length; ended();
  assert.equal(h.reports.length, length); assert.equal(h.files[0].paused, true); assert.equal(h.timers.size, 0);
});
test('missing media and stalled audio expose errors and do not retry', () => {
  for (const mode of ['error', 'timeout']) {
    const h = setup([]); h.caller.call(1, 'en-GB');
    if (mode === 'error') h.files[0].onerror(); else h.timeout(15000);
    assert.equal(h.reports.at(-1).state, 'error'); assert.equal(h.files.length, 1);
  }
});
test('autoplay rejection is reported; rejection after stop cannot change state', async () => {
  for (const stop of [false, true]) {
    const reports = [];
    const caller = create({ phrase, report: r => reports.push(r), Audio: class {
      play() { return Promise.reject({ name: 'NotAllowedError' }); }
      pause() {} removeAttribute() {} load() {}
    } });
    caller.call(1, 'en-GB'); if (stop) caller.stop();
    await Promise.resolve(); await Promise.resolve();
    assert.equal(reports.at(-1).state, stop ? 'offline' : 'error'); caller.stop();
  }
});
test('file contract covers every locale/style/number and rejects unsafe inputs', () => {
  for (const lang of languages) for (const style of ['clean', 'cheeky']) for (let n = 1; n <= 90; n++) {
    assert.equal(audioPath(n, lang, style), `/player/bingo-audio/${lang}/${lang === 'en' ? style : 'clean'}/${n}.wav`);
  }
  for (const n of [0, 91, NaN, '../x', 1.5]) assert.throws(() => audioPath(n, 'en', 'clean'));
  assert.throws(() => audioPath(1, '../../x', 'clean'));
});
