/* One active call, entirely local: browser voice or packaged WAV. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PTBingoCaller = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const languages = ['en', 'fr', 'es', 'de', 'it', 'pt', 'pl', 'ru', 'zh', 'ja'];
  function audioPath(n, locale, style) {
    const lang = String(locale).toLowerCase().split('-')[0];
    if (!Number.isInteger(n) || n < 1 || n > 90 || !languages.includes(lang)) throw new Error('Unsupported call');
    return `/player/bingo-audio/${lang}/${lang === 'en' && style === 'cheeky' ? 'cheeky' : 'clean'}/${n}.wav`;
  }
  function create({ synth, Utterance, Audio, phrase, report = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
    let generation = 0, audio = null, timer = null, utterance = null;
    function stop() {
      generation++;
      clearTimer(timer);
      timer = null;
      if (utterance) utterance.onstart = utterance.onend = utterance.onerror = null;
      utterance = null;
      if (synth) synth.cancel();
      if (audio) { audio.onended = audio.onerror = null; audio.pause(); audio.removeAttribute('src'); audio.load(); audio = null; }
    }
    function call(n, locale, style, offline = false) {
      stop();
      const id = generation;
      let started = false, fallback = false, finished = false;
      const emit = (state, detail) => { if (id === generation) report({ state, detail, number: n, locale }); };
      const finish = (state, detail) => {
        if (id !== generation || finished) return;
        finished = true;
        clearTimer(timer);
        emit(state, detail);
      };
      function playFile(reason) {
        if (id !== generation || fallback || finished) return;
        fallback = true;
        clearTimer(timer);
        if (utterance) utterance.onstart = utterance.onend = utterance.onerror = null;
        if (synth) synth.cancel();
        emit('offline', reason);
        try {
          audio = new Audio(audioPath(n, locale, style));
          audio.onended = () => finish('complete', 'offline');
          audio.onerror = () => finish('error', 'offline-media-error');
          timer = setTimer(() => {
            if (id !== generation || finished) return;
            audio.pause();
            finish('error', 'offline-timeout');
          }, 15000);
          Promise.resolve(audio.play()).catch((err) => finish('error', err.name || 'offline-play-failed'));
        } catch (err) { finish('error', err.message); }
      }
      if (offline || !synth || !Utterance) { playFile(offline ? 'forced' : 'speech-unavailable'); return; }
      try {
        const voices = synth.getVoices();
        const lang = locale.toLowerCase();
        // Never pick a network voice for an offline club caller.
        const local = voices.filter((v) => v.localService === true);
        const voice = local.find((v) => v.lang.toLowerCase() === lang) ||
          local.find((v) => v.lang.toLowerCase().split('-')[0] === lang.split('-')[0]);
        if (!voice) { playFile('no-local-voice'); return; }
        utterance = new Utterance(phrase(n, locale, style));
        utterance.lang = locale;
        utterance.voice = voice;
        utterance.rate = 0.85;
        utterance.onstart = () => {
          if (id !== generation || fallback || finished) return;
          started = true;
          clearTimer(timer);
          emit('speaking', voice.lang);
          timer = setTimer(() => {
            if (id !== generation || finished) return;
            finish('error', 'speech-completion-timeout');
            synth.cancel();
          }, 15000);
        };
        utterance.onend = () => { if (!fallback) finish('complete', 'speech'); };
        utterance.onerror = (event) => {
          if (id !== generation || fallback || finished) return;
          // A partially spoken call must never be repeated by the fallback.
          if (started) finish('error', event.error || 'speech-error');
          else playFile(event.error || 'speech-error');
        };
        timer = setTimer(() => playFile('speech-start-timeout'), 1500);
        emit('starting', { localVoices: local.length, voices: voices.length });
        synth.speak(utterance);
      } catch (err) {
        if (started) finish('error', err.message);
        else playFile('speech-exception');
      }
    }
    return { call, stop };
  }
  return { create, audioPath, languages };
});
