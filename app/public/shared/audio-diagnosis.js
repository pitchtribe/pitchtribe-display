/* Turns four sound-check observations into one verdict and one owner.

   A screen that shows the Bingo numbers but calls none of them out has three
   possible faults, and they belong to different people. `pitchtribe-audio-check`
   answers the operating system's half on the card. This answers the browser's
   half from inside the page, which is the only place the voice list and the
   packaged bank can actually be seen.

   Every audible step carries two separate things: what the browser observed,
   and whether a human in the room heard it. They are not the same evidence and
   this never treats one as the other — a resolved play() promise is not sound
   coming out of a television. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PTAudioDiagnosis = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const INCOMPLETE = 'incomplete';

  /* heard: 'yes' | 'no' | 'unknown' (not answered yet)
     step:  { run: boolean, ok: boolean, detail?: string, heard?: string } */
  function step(value) {
    const s = value || {};
    return { run: s.run === true, ok: s.ok === true, detail: s.detail || '', heard: s.heard || 'unknown' };
  }

  function diagnose(observations) {
    const o = observations || {};
    const tone = step(o.tone);
    const clip = step(o.clip);
    const speech = step(o.speech);
    const voices = o.voices && typeof o.voices === 'object' ? o.voices : null;

    if (!tone.run) {
      return result(INCOMPLETE, 'none', 'Start with the test tone.', [
        'Turn the television up, then run step 1.',
      ]);
    }

    if (!tone.ok) {
      return result('no-browser-audio-device', 'embedded',
        'This browser cannot open an audio device at all' + suffix(tone.detail) + '.', [
          'Nothing the page does can produce sound until the card has an output.',
          'On the card, run: pitchtribe-audio-check',
          'Report the output on PIT-402.',
        ]);
    }

    if (tone.heard === 'no') {
      return result('browser-audio-inaudible', 'embedded',
        'The browser played a tone and the room heard nothing. The fault is between the browser and the television, not in the caller.', [
          'On the card, run: pitchtribe-audio-check',
          'It reports the sound cards, which HDMI socket the television is on, and which one the kiosk is using.',
          'If the kiosk is on the wrong card: systemctl restart pitchtribe-kiosk',
          'A voice caller cannot help here — a packaged clip would be just as silent.',
        ]);
    }

    if (tone.heard !== 'yes') return result(INCOMPLETE, 'none', 'Answer whether you heard the tone.', ['Step 1 needs a yes or a no.']);

    /* Browser audio is audible from here. */

    if (!clip.run) {
      return result(INCOMPLETE, 'none', 'Browser audio is audible. Now test the packaged clip.', ['Run step 2.']);
    }

    if (!clip.ok) {
      const missing = clip.detail === 'missing';
      return result(missing ? 'bank-missing' : 'bank-unplayable', missing ? 'release' : 'frontend',
        missing
          ? 'Browser audio works, but this card has no packaged caller audio installed.'
          : 'Browser audio works, but the packaged clip would not play' + suffix(clip.detail) + '.',
        missing
          ? [
            'This card is running a release from before the audio bank (PIT-407).',
            'The offline caller and its bank are not in any release yet.',
            'Until the card is updated, the screen can only call numbers if Chromium has its own voice — see step 3.',
          ]
          : [
            'The files are installed but this browser rejected one.',
            'On the card: node scripts/verify-bingo-audio.mjs /opt/pitchtribe/app/public/player/bingo-audio',
            'Report the detail above on PIT-407.',
          ]);
    }

    if (clip.heard === 'no') {
      return result('clip-inaudible', 'frontend',
        'The tone was audible but the packaged clip was not, even though the browser played it to the end.', [
          'Check the television volume did not change between the two steps.',
          'Report this on PIT-407 with the clip detail shown above — a tone and a WAV taking different paths is a real fault.',
        ]);
    }

    if (clip.heard !== 'yes') return result(INCOMPLETE, 'none', 'Answer whether you heard the clip.', ['Step 2 needs a yes or a no.']);

    /* The packaged bank is installed and audible on this television. */

    if (voices && voices.local === 0) {
      return result('no-local-voice', 'frontend',
        'The packaged clip is audible and Chromium offers this page no local voice at all' +
        (voices.total > 0 ? ' (' + voices.total + ' voice(s), none of them local)' : ' (the voice list is empty)') +
        '. This is the fault the offline caller exists to fix, and the audio it needs works.', [
          'The caller does not need Chromium speech: it falls back to the packaged clip you just heard.',
          'No card or television change is needed.',
          'Record this result on PIT-405 — it is the diagnosis that was missing.',
        ]);
    }

    if (!speech.run) {
      return result(INCOMPLETE, 'none', 'The packaged clip is audible. Now test Chromium speech.', ['Run step 3.']);
    }

    if (!speech.ok) {
      return result('speech-silent', 'frontend',
        'The packaged clip is audible and Chromium speech produced no result' + suffix(speech.detail) + '.', [
          'The caller treats this exactly as you just saw it: it stops waiting and plays the packaged clip instead.',
          'No card or television change is needed.',
          'Record this result on PIT-405.',
        ]);
    }

    if (speech.heard === 'no') {
      return result('speech-inaudible', 'frontend',
        'Chromium reported that it spoke, but nothing was heard. Browser speech on this card cannot be trusted even though it claims to work.', [
          'This is the worst case to detect automatically, and the reason the caller never relies on a claim of success.',
          'Force the packaged clips: open /player/?screen=SCREEN&bingoAudio=offline',
          'Record this result on PIT-405 — speech that lies about succeeding needs the offline path on by default.',
        ]);
    }

    if (speech.heard !== 'yes') return result(INCOMPLETE, 'none', 'Answer whether you heard the spoken phrase.', ['Step 3 needs a yes or a no.']);

    return result('all-audible', 'none',
      'Tone, packaged clip and Chromium speech were all heard on this television. Sound on this card is not the problem.', [
        'If the Bingo screen is still silent, the fault is in when the caller is asked to speak, not in whether it can.',
        'Open /player/?screen=SCREEN, call a number, and report window.ptBingoAudioStatus on PIT-405.',
      ]);
  }

  function suffix(detail) { return detail ? ' (' + detail + ')' : ''; }

  function result(verdict, owner, summary, actions) {
    return { verdict, owner, summary, actions, complete: verdict !== INCOMPLETE };
  }

  return { diagnose };
});
