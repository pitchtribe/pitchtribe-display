'use strict';
/* The sound-check page exists to send one fault to one owner. If this logic is
   wrong it sends a clubhouse to the wrong team: a silent television blamed on
   the caller, or an empty Chromium voice list blamed on an HDMI cable. These
   tests pin every route through it, including the ones that must refuse to
   conclude anything yet. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { diagnose } = require('../public/shared/audio-diagnosis');

const heard = (extra) => Object.assign({ run: true, ok: true, heard: 'yes' }, extra);

test('nothing run concludes nothing and asks for the tone', () => {
  for (const input of [undefined, {}, { tone: {} }]) {
    const d = diagnose(input);
    assert.equal(d.verdict, 'incomplete');
    assert.equal(d.complete, false);
    assert.equal(d.owner, 'none');
    assert.ok(d.actions.length > 0, 'an incomplete check must still say what to do next');
  }
});

test('a browser that cannot open an output at all is the card, not the caller', () => {
  const d = diagnose({ tone: { run: true, ok: false, detail: 'no AudioContext' } });
  assert.equal(d.verdict, 'no-browser-audio-device');
  assert.equal(d.owner, 'embedded');
  assert.match(d.summary, /no AudioContext/);
});

test('a tone the browser played and the room did not hear is routing, and says so', () => {
  const d = diagnose({ tone: { run: true, ok: true, heard: 'no' } });
  assert.equal(d.verdict, 'browser-audio-inaudible');
  assert.equal(d.owner, 'embedded');
  assert.ok(d.actions.some((a) => a.includes('pitchtribe-audio-check')));
  // The whole point: do not let anyone chase the caller for this.
  assert.ok(d.actions.some((a) => /packaged clip would be just as silent/.test(a)));
});

test('an unanswered tone does not fall through to a conclusion', () => {
  const d = diagnose({ tone: { run: true, ok: true }, clip: heard(), speech: heard() });
  assert.equal(d.verdict, 'incomplete');
});

test('audible tone and a 404 bank is an un-updated card, not a broken one', () => {
  const d = diagnose({ tone: heard(), clip: { run: true, ok: false, detail: 'missing' } });
  assert.equal(d.verdict, 'bank-missing');
  assert.equal(d.owner, 'release');
  assert.ok(d.actions.some((a) => /not in any release yet/.test(a)));
});

test('audible tone and a bank the browser rejects is ours', () => {
  const d = diagnose({ tone: heard(), clip: { run: true, ok: false, detail: 'decoded to pure silence' } });
  assert.equal(d.verdict, 'bank-unplayable');
  assert.equal(d.owner, 'frontend');
  assert.match(d.summary, /pure silence/);
  assert.ok(d.actions.some((a) => a.includes('verify-bingo-audio.mjs')));
});

test('a tone heard and a clip not heard is reported rather than averaged away', () => {
  const d = diagnose({ tone: heard(), clip: { run: true, ok: true, heard: 'no' } });
  assert.equal(d.verdict, 'clip-inaudible');
  assert.equal(d.owner, 'frontend');
});

test('an audible clip and an empty voice list is the diagnosis the caller was built for', () => {
  const d = diagnose({ tone: heard(), clip: heard(), voices: { total: 0, local: 0 } });
  assert.equal(d.verdict, 'no-local-voice');
  assert.equal(d.owner, 'frontend');
  assert.match(d.summary, /the voice list is empty/);
  assert.ok(d.actions.some((a) => /No card or television change is needed/.test(a)));
});

test('network-only voices count as no voice, and the count is reported', () => {
  const d = diagnose({ tone: heard(), clip: heard(), voices: { total: 3, local: 0 } });
  assert.equal(d.verdict, 'no-local-voice');
  assert.match(d.summary, /3 voice\(s\), none of them local/);
});

test('an empty voice list is concluded without needing the speech step run', () => {
  const d = diagnose({ tone: heard(), clip: heard(), voices: { total: 0, local: 0 }, speech: {} });
  assert.equal(d.verdict, 'no-local-voice');
  assert.equal(d.complete, true);
});

test('with local voices present, the speech step is still required', () => {
  const d = diagnose({ tone: heard(), clip: heard(), voices: { total: 2, local: 2 } });
  assert.equal(d.verdict, 'incomplete');
  assert.ok(d.actions.some((a) => a.includes('step 3')));
});

test('speech that fires no events is reported as the thing the caller stops waiting for', () => {
  const d = diagnose({
    tone: heard(), clip: heard(), voices: { total: 2, local: 2 },
    speech: { run: true, ok: false, detail: 'no events at all within 4 s' },
  });
  assert.equal(d.verdict, 'speech-silent');
  assert.equal(d.owner, 'frontend');
  assert.match(d.summary, /no events at all/);
});

test('speech that claims success but is not heard is called out as untrustworthy', () => {
  const d = diagnose({
    tone: heard(), clip: heard(), voices: { total: 2, local: 2 },
    speech: { run: true, ok: true, heard: 'no' },
  });
  assert.equal(d.verdict, 'speech-inaudible');
  assert.equal(d.owner, 'frontend');
  assert.ok(d.actions.some((a) => a.includes('bingoAudio=offline')));
});

test('an unanswered speech step does not become a pass', () => {
  const d = diagnose({
    tone: heard(), clip: heard(), voices: { total: 2, local: 2 },
    speech: { run: true, ok: true },
  });
  assert.equal(d.verdict, 'incomplete');
});

test('all three heard clears sound entirely and points at when the caller is asked', () => {
  const d = diagnose({
    tone: heard(), clip: heard(), voices: { total: 2, local: 2 }, speech: heard(),
  });
  assert.equal(d.verdict, 'all-audible');
  assert.equal(d.owner, 'none');
  assert.equal(d.complete, true);
  assert.ok(d.actions.some((a) => a.includes('ptBingoAudioStatus')));
});

test('every verdict names an owner the page has a colour for and at least one action', () => {
  const owners = new Set(['embedded', 'frontend', 'release', 'none']);
  const inputs = [
    {},
    { tone: { run: true, ok: false } },
    { tone: { run: true, ok: true, heard: 'no' } },
    { tone: heard(), clip: { run: true, ok: false, detail: 'missing' } },
    { tone: heard(), clip: { run: true, ok: false, detail: 'HTTP 500' } },
    { tone: heard(), clip: { run: true, ok: true, heard: 'no' } },
    { tone: heard(), clip: heard(), voices: { total: 0, local: 0 } },
    { tone: heard(), clip: heard(), voices: { total: 1, local: 1 }, speech: { run: true, ok: false } },
    { tone: heard(), clip: heard(), voices: { total: 1, local: 1 }, speech: { run: true, ok: true, heard: 'no' } },
    { tone: heard(), clip: heard(), voices: { total: 1, local: 1 }, speech: heard() },
  ];
  for (const input of inputs) {
    const d = diagnose(input);
    assert.ok(owners.has(d.owner), 'unknown owner ' + d.owner);
    assert.ok(d.summary && d.summary.length > 0);
    assert.ok(Array.isArray(d.actions) && d.actions.length > 0, d.verdict + ' gives no action');
  }
});
