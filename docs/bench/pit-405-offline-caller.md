# Bingo caller diagnosis and acceptance

## Status

Application implementation is tested with simulated browser APIs. It is **not release-ready**: the packaged WAV bank is absent, and actual browser/Pi/TV playback has not been verified. Empty voices on the affected TV is a hypothesis, not a diagnosis. No merge or release is authorized by this document.

The old player submitted speech without handling voice availability, errors, or start failure. The new caller selects only local matching voices. No matching voice, a pre-start error, or 1.5 seconds without a start event selects packaged WAV playback. After speech starts, an error is reported without repeating the phrase. Both engines are stopped on the next call, mute, undo/reset, or takeover exit. Initial board loading and repeated game snapshots retain the existing no-replay behavior.

Browser cancel is the platform mechanism used to stop pending speech before fallback. A browser that ignores cancel cannot be guaranteed not to speak later; test that on target Chromium. Use `?screen=SCREEN&bingoAudio=offline` to bypass speech completely during acceptance and for a known-bad speech engine. This option still requires the packaged bank.

## Asset contract (blocking)

Package under `app/public/player/bingo-audio/{lang}/{style}/{n}.wav`:

- 1–90, English `en/clean` and `en/cheeky`: exact shared `PTBingoCalls.phrase` output.
- 1–90, `fr`, `es`, `de`, `it`, `pt`, `pl`, `ru`, `zh`, `ja`: `clean` directory, number spoken twice in that language (990 files total).
- No network speech services at runtime; no extra guest/admin routes or permissions.
- Build-time generation should fail for unavailable locales, record voice/tool/license provenance, and verify each WAV decodes. Do not silently substitute English, especially for Japanese or Mandarin.
- Include bank in both regular app and Pi release packaging. A missing file currently gives a visible caller-unavailable message, not working offline speech.

## Automated evidence

`node --test app/test/bingo-caller.test.js` covers phrase preservation, empty/remote/wrong-language voices, late voice availability, error before and after start, start and completion timeout, supersession, stop, missing media, media timeout, autoplay rejection and safe finite asset paths. These are deterministic state-machine tests, not proof of audible output.

## Reproducible browser and Pi acceptance

1. Record app revision, image version, Chromium version, TV model/input and whether TV was powered on before or after Pi boot. Record output from the existing OS audio check separately. Do not infer successful HDMI playback from a resolved browser promise.
2. Inspect `speechSynthesis.getVoices().map(v => ({lang:v.lang, local:v.localService}))` initially and after `voiceschanged`. Record the lists; do not infer missing voices solely from silence.
3. Open `/player/?screen=SCREEN`, enable Bingo and voice from the authenticated dashboard. On an existing game, reload and confirm zero speech. Call 11 and 69 in clean and cheeky style. Listen to exact phrases once. Check console `[bingo-audio]` and `window.ptBingoAudioStatus` for selected path and reason.
4. Disconnect internet while retaining local Pi access. Open `/player/?screen=SCREEN&bingoAudio=offline`. Call 1, 11, 69 and 90; hear each once. Repeat with every screen language. Confirm all WAV requests go only to the Pi and return decodable audio. Check asset matrix before release.
5. Call two numbers rapidly. Only the newest may continue. While speaking, separately mute, undo, reset and leave takeover. No old call may resume. Repeated manifest/SSE snapshots must not repeat a call.
6. Block one WAV request: the caller must show “Caller audio unavailable. Read the number on screen.” No repeated retry or stale call. Restore the file and call a new number; the warning must clear.
7. In a fresh browser profile with autoplay blocked, confirm `NotAllowedError` is visible in diagnostic state and the same error message appears. Verify normal kiosk launch policy permits local audio without adding guest/admin access. Do not treat autoplay denial as missing voices.
8. Repeat normal and forced offline paths after TV hotplug, reboot, and network reconnect. Confirm older pending calls do not play on reconnect. Compare native OS test tone with browser WAV playback to distinguish routing from speech failure.

Pass requires observed audible output, exact language/style, no duplicate or stale speech, and clear failure indication. Attach actual outcomes and logs to the issue. The mock suite alone does not satisfy hardware acceptance.
