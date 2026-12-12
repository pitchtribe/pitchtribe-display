/* The browser's half of the Bingo caller sound check.

   `pitchtribe-audio-check` runs on the card and answers the operating system's
   half. It cannot answer this half: the voice list Chromium offers a page, and
   whether the packaged bank decodes and plays, are only visible from inside the
   page. Its closing instruction is to collect the voice list from the browser —
   this is where that happens, in letters big enough to read off a television.

   Nothing here is treated as proof of audible output on its own. Every audible
   step asks the room, because a resolved play() promise is not a sound. */
'use strict';
(function () {
  const CLIP = { n: 11, locale: 'en-GB', style: 'clean' };
  const SPEECH_TIMEOUT = 4000;
  const PLAY_TIMEOUT = 15000;

  const observations = { tone: {}, clip: {}, speech: {}, voices: null };
  const facts = [];
  let context = null;

  const $ = (sel) => document.querySelector(sel);
  const machineEl = (key) => document.querySelector('[data-machine="' + key + '"]');
  const heardEl = (key) => document.querySelector('[data-heard="' + key + '"]');

  /* Chromium reports an empty voice list and then fires `voiceschanged` with
     the real one, so the voice line is rewritten rather than repeated. */
  function note(line, key) {
    const at = key ? facts.findIndex((f) => f.key === key) : -1;
    if (at >= 0) facts[at] = { key, line };
    else facts.push({ key: key || null, line });
  }

  function setMachine(key, state, text) {
    const el = machineEl(key);
    if (!el) return;
    el.dataset.state = state;
    el.textContent = text;
  }

  function expectedWords() {
    try {
      if (window.PTBingoCalls && typeof window.PTBingoCalls.phrase === 'function') {
        return window.PTBingoCalls.phrase(CLIP.n, CLIP.locale, CLIP.style);
      }
    } catch (err) { /* the shell is still useful without the phrase table */ }
    return 'eleven';
  }

  function clipPath() {
    try {
      if (window.PTBingoCaller && typeof window.PTBingoCaller.audioPath === 'function') {
        return window.PTBingoCaller.audioPath(CLIP.n, CLIP.locale, CLIP.style);
      }
    } catch (err) { /* fall through to the contract path */ }
    return '/player/bingo-audio/en/clean/' + CLIP.n + '.wav';
  }

  /* ---------- verdict ---------- */

  const TITLES = {
    incomplete: 'Keep going',
    'no-browser-audio-device': 'The card has no usable audio output',
    'browser-audio-inaudible': 'Sound is not reaching the television',
    'bank-missing': 'This card has no caller audio installed',
    'bank-unplayable': 'The packaged audio will not play here',
    'clip-inaudible': 'The tone was heard and the clip was not',
    'no-local-voice': 'Chromium has no voice — the packaged caller is the fix',
    'speech-silent': 'Chromium speech does nothing here',
    'speech-inaudible': 'Chromium claims it spoke, but nothing was heard',
    'all-audible': 'Everything was heard',
  };

  function render() {
    const d = window.PTAudioDiagnosis.diagnose(observations);
    const box = $('#verdict');
    box.dataset.owner = d.owner;
    box.querySelector('.verdict-title').textContent = TITLES[d.verdict] || d.verdict;
    box.querySelector('.verdict-summary').textContent = d.summary;
    const list = box.querySelector('.verdict-actions');
    list.textContent = '';
    d.actions.forEach((action) => {
      const li = document.createElement('li');
      li.textContent = action;
      list.appendChild(li);
    });
    renderReport(d);
  }

  function renderReport(d) {
    const lines = [
      'PitchTribe sound check',
      'when:    ' + new Date().toISOString(),
      'page:    ' + location.href,
      'agent:   ' + navigator.userAgent,
      '',
    ];
    facts.forEach((f) => lines.push(f.line));
    lines.push('');
    lines.push('verdict: ' + d.verdict + (d.owner !== 'none' ? ' (' + d.owner + ')' : ''));
    lines.push('         ' + d.summary);
    $('#report').textContent = lines.join('\n');
  }

  /* ---------- step 1: a tone the page makes itself ---------- */

  async function runTone() {
    setMachine('tone', 'busy', 'Playing a 440 Hz tone for 2 seconds…');
    observations.tone = { run: true, ok: false };
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) throw new Error('no AudioContext in this browser');
      context = context || new Ctx();
      if (context.state === 'suspended') await context.resume();
      if (context.state !== 'running') throw new Error('audio context stayed ' + context.state);

      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.type = 'sine';
      osc.frequency.value = 440;
      const t = context.currentTime;
      /* Ramped, so a television does not get a click at each end. */
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.25, t + 0.05);
      gain.gain.setValueAtTime(0.25, t + 1.9);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 2);
      osc.connect(gain).connect(context.destination);
      osc.start(t);
      osc.stop(t + 2);
      await new Promise((resolve) => { osc.onended = resolve; setTimeout(resolve, 2600); });

      observations.tone.ok = true;
      const detail = 'played 2.0 s at ' + Math.round(context.sampleRate) + ' Hz, output ' +
        (context.destination.channelCount || '?') + ' channel(s)';
      setMachine('tone', 'ok', 'Browser says: ' + detail + '.');
      note('tone:    ok — ' + detail);
    } catch (err) {
      observations.tone.detail = err.message || String(err);
      setMachine('tone', 'bad', 'Browser could not play a tone: ' + observations.tone.detail);
      note('tone:    FAILED — ' + observations.tone.detail);
    }
    heardEl('tone').hidden = false;
    render();
  }

  /* The decoder resamples to the AudioContext's own rate, so asking the decoded
     buffer what format the file is gives the sound card's answer, not the
     file's. The header is the only place the installed format can be read. */
  function wavHeader(bytes) {
    try {
      const view = new DataView(bytes);
      if (view.byteLength < 44) return null;
      const tag = (at) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
      if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
      let at = 12;
      while (at + 8 <= view.byteLength) {
        const id = tag(at);
        const size = view.getUint32(at + 4, true);
        if (id === 'fmt ' && at + 24 <= view.byteLength) {
          return {
            format: view.getUint16(at + 8, true),
            channels: view.getUint16(at + 10, true),
            sampleRate: view.getUint32(at + 12, true),
            bits: view.getUint16(at + 22, true),
          };
        }
        at += 8 + size + (size % 2);
      }
    } catch (err) { /* an unreadable header is not worth failing the step for */ }
    return null;
  }

  /* ---------- step 2: a real clip from the packaged bank ---------- */

  async function runClip() {
    const path = clipPath();
    setMachine('clip', 'busy', 'Fetching ' + path + '…');
    observations.clip = { run: true, ok: false };
    try {
      const response = await fetch(path, { cache: 'no-store' });
      if (response.status === 404) throw Object.assign(new Error('not installed on this card'), { kind: 'missing' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const bytes = await response.arrayBuffer();
      const type = response.headers.get('content-type') || 'none';

      const Ctx = window.AudioContext || window.webkitAudioContext;
      context = context || new Ctx();
      if (context.state === 'suspended') await context.resume();
      const buffer = await context.decodeAudioData(bytes.slice(0));

      let peak = 0;
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const data = buffer.getChannelData(c);
        for (let i = 0; i < data.length; i++) { const v = Math.abs(data[i]); if (v > peak) peak = v; }
      }
      if (peak === 0) throw new Error('the file decoded to pure silence');

      const header = wavHeader(bytes);
      const format = header
        ? header.channels + ' channel(s), ' + header.sampleRate + ' Hz, ' + header.bits + '-bit'
        : 'unreadable WAV header';
      const described = (bytes.byteLength / 1024).toFixed(0) + ' kB, ' + type + ', ' + format + ', ' +
        buffer.duration.toFixed(2) + ' s, peak ' + peak.toFixed(2) +
        ' (decoded at ' + Math.round(buffer.sampleRate) + ' Hz by this card)';
      setMachine('clip', 'busy', described + ' — playing it now…');

      /* Played through an Audio element, which is what the caller itself uses. */
      const started = Date.now();
      const audio = new Audio(path);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { audio.pause(); reject(new Error('did not finish within 15 s')); }, PLAY_TIMEOUT);
        audio.onended = () => { clearTimeout(timer); resolve(); };
        audio.onerror = () => { clearTimeout(timer); reject(new Error('the media element rejected it')); };
        Promise.resolve(audio.play()).catch((err) => { clearTimeout(timer); reject(new Error(err.name || 'play() was refused')); });
      });
      const elapsed = Date.now() - started;

      observations.clip.ok = true;
      setMachine('clip', 'ok', 'Browser says: ' + described + '; played to the end in ' + elapsed + ' ms. ' +
        'You should have heard a voice say "' + expectedWords() + '".');
      note('clip:    ok — ' + path + ' — ' + described + '; ended in ' + elapsed + ' ms');
    } catch (err) {
      observations.clip.detail = err.kind === 'missing' ? 'missing' : (err.message || String(err));
      setMachine('clip', 'bad', err.kind === 'missing'
        ? 'Not installed: ' + path + ' returned 404. This card predates the packaged caller audio.'
        : 'Browser could not play the packaged clip: ' + observations.clip.detail);
      note('clip:    FAILED — ' + path + ' — ' + observations.clip.detail);
    }
    heardEl('clip').hidden = !observations.clip.ok;
    render();
  }

  /* ---------- step 3: Chromium's own speech ---------- */

  function voiceList() {
    const synth = window.speechSynthesis;
    if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return null;
    let voices = [];
    try { voices = synth.getVoices() || []; } catch (err) { return { total: 0, local: 0, broken: err.message }; }
    const local = voices.filter((v) => v.localService === true);
    return {
      total: voices.length,
      local: local.length,
      english: local.filter((v) => String(v.lang || '').toLowerCase().indexOf('en') === 0).length,
      names: voices.slice(0, 12).map((v) => v.lang + (v.localService ? '' : ' (network)')),
    };
  }

  function showVoices() {
    const el = document.querySelector('[data-voices]');
    const v = voiceList();
    observations.voices = v;
    if (!v) {
      el.textContent = 'This browser has no speechSynthesis at all. The packaged clips are the only caller it can have.';
      note('voices:  speechSynthesis absent', 'voices');
      return;
    }
    el.textContent = v.total === 0
      ? 'The voice list is empty. Chromium is offering this page no voice whatsoever.'
      : v.total + ' voice(s), ' + v.local + ' of them local: ' + v.names.join(', ') + (v.total > 12 ? ', …' : '');
    note('voices:  total=' + v.total + ' local=' + v.local + (v.names ? ' [' + v.names.join(' ') + ']' : ''), 'voices');
    if (v.local === 0) render();
  }

  async function runSpeech() {
    const synth = window.speechSynthesis;
    observations.speech = { run: true, ok: false };
    const words = expectedWords();
    if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') {
      observations.speech.detail = 'no speechSynthesis';
      setMachine('speech', 'bad', 'This browser has no speech engine to ask.');
      note('speech:  FAILED — no speechSynthesis');
      render();
      return;
    }
    setMachine('speech', 'busy', 'Asking Chromium to say "' + words + '"…');
    const events = [];
    try {
      synth.cancel();
      const utterance = new window.SpeechSynthesisUtterance(words);
      utterance.lang = CLIP.locale;
      utterance.rate = 0.85;
      const v = observations.voices;
      if (v && v.local > 0) {
        const match = synth.getVoices().filter((x) => x.localService === true)
          .find((x) => String(x.lang || '').toLowerCase().indexOf('en') === 0);
        if (match) utterance.voice = match;
      }
      await new Promise((resolve) => {
        const done = setTimeout(resolve, SPEECH_TIMEOUT);
        utterance.onstart = () => events.push('start');
        utterance.onend = () => { events.push('end'); clearTimeout(done); resolve(); };
        utterance.onerror = (e) => { events.push('error:' + ((e && e.error) || 'unknown')); clearTimeout(done); resolve(); };
        synth.speak(utterance);
      });
      synth.cancel();

      const fired = events.length ? events.join(', ') : 'no events at all within ' + (SPEECH_TIMEOUT / 1000) + ' s';
      observations.speech.ok = events.indexOf('start') !== -1 && events.indexOf('end') !== -1;
      observations.speech.detail = fired;
      setMachine('speech', observations.speech.ok ? 'ok' : 'bad', 'Chromium reported: ' + fired + '.' +
        (observations.speech.ok ? ' You should have heard "' + words + '".' : ' This is exactly what the caller stops waiting for.'));
      note('speech:  ' + (observations.speech.ok ? 'ok' : 'FAILED') + ' — ' + fired);
    } catch (err) {
      observations.speech.detail = err.message || String(err);
      setMachine('speech', 'bad', 'Asking Chromium to speak threw: ' + observations.speech.detail);
      note('speech:  FAILED — threw ' + observations.speech.detail);
    }
    heardEl('speech').hidden = !observations.speech.ok;
    render();
  }

  /* ---------- wiring ---------- */

  const runners = { tone: runTone, clip: runClip, speech: runSpeech };

  document.addEventListener('click', (event) => {
    const run = event.target.getAttribute && event.target.getAttribute('data-run');
    if (run && runners[run]) {
      event.target.disabled = true;
      Promise.resolve(runners[run]()).then(() => { event.target.disabled = false; });
      return;
    }
    const answer = event.target.getAttribute && event.target.getAttribute('data-answer');
    if (!answer) return;
    const parts = answer.split(':');
    const key = parts[0];
    observations[key].heard = parts[1];
    const box = heardEl(key);
    box.querySelector('.answer').textContent = parts[1] === 'yes' ? 'Heard.' : 'Not heard.';
    box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    note('heard:   ' + key + ' = ' + parts[1]);
    render();
  });

  showVoices();
  if (window.speechSynthesis && typeof window.speechSynthesis.addEventListener === 'function') {
    /* Chromium commonly reports an empty list until this fires. */
    window.speechSynthesis.addEventListener('voiceschanged', showVoices, { once: true });
  }
  render();
})();
