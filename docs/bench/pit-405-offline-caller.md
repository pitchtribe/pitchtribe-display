# Bingo caller diagnosis and acceptance

## Status

Application implementation is tested with simulated browser APIs. The packaged WAV bank is now present (PIT-407) and has been decoded and played by a real browser off the real app server. It is still **not release-ready**: no clip has been heard out of a Pi, a TV or a clubhouse. Empty voices on the affected TV is a hypothesis, not a diagnosis. No merge or release is authorized by this document.

The old player submitted speech without handling voice availability, errors, or start failure. The new caller selects only local matching voices. No matching voice, a pre-start error, or 1.5 seconds without a start event selects packaged WAV playback. After speech starts, an error is reported without repeating the phrase. Both engines are stopped on the next call, mute, undo/reset, or takeover exit. Initial board loading and repeated game snapshots retain the existing no-replay behavior.

Browser cancel is the platform mechanism used to stop pending speech before fallback. A browser that ignores cancel cannot be guaranteed not to speak later; test that on target Chromium. Use `?screen=SCREEN&bingoAudio=offline` to bypass speech completely during acceptance and for a known-bad speech engine. This option still requires the packaged bank.

## Asset contract (met, PIT-407)

Packaged under `app/public/player/bingo-audio/{lang}/{style}/{n}.wav` — 990 files,
103 MB, built by `scripts/build-bingo-audio.mjs` from eSpeak NG 1.52.0. Voice,
licence and regeneration are recorded in
`app/public/player/bingo-audio/PROVENANCE.md`; per-file words, voice, duration
and SHA-256 are in `manifest.json` beside it.

- 1–90, English `en/clean` and `en/cheeky`: synthesised from the shared `PTBingoCalls.phrase` output, read from that module rather than copied.
- 1–90, `fr`, `es`, `de`, `it`, `pt`, `pl`, `ru`, `zh`, `ja`: `clean` directory, number spoken twice in that language by that language's own voice.
- No network speech service at runtime, and no new route or permission: the files sit under the existing `/player` static mount, which the player CSP already allows as `media-src 'self'`.
- Generation fails rather than substituting English — a missing voice, a voice that yields no phonemes for the words, or a silent clip stops the build. Japanese and Mandarin are read in-language (`90` → *kyuu-juu*, *jiǔ shí*).
- In both packagings. `deploy/install.sh` copies the whole app; `image/build.sh` now also checks the bank in the installed image root, with the image's own node, and logs what it costs and what is left free. A **player** card is a kiosk pointed at another PitchTribe and installs no app at all, so it fetches the bank over the LAN from its server card — the image build asserts it has no local copy and says where its audio comes from. Acceptance step 4 on a player Pi is therefore testing that the *server* card serves the bank with the internet disconnected; losing the LAN server is a different failure from being offline.

What is still not proven is audible output. The clips decode and play in a
browser; nobody has heard one in a room.

## Automated evidence

`node --test app/test/bingo-caller.test.js` covers phrase preservation, empty/remote/wrong-language voices, late voice availability, error before and after start, start and completion timeout, supersession, stop, missing media, media timeout, autoplay rejection and safe finite asset paths. These are deterministic state-machine tests, not proof of audible output.

`node scripts/verify-bingo-audio.mjs` checks the bank itself — the full 990-file
matrix against the manifest, SHA-256, WAV format, duration, non-silence, and
each clip's words against the shared phrase table, so English in `ja/` or 90 kB
of silence fails rather than passing as a file that exists. It runs in app CI
and again inside `image/build.sh` against the installed copy.

### Browser evidence (PIT-407, headless Chromium 159.0.8154.6)

Against the real app server and the real `/player` route, launched with the
kiosk's own `--autoplay-policy=no-user-gesture-required`:

- 44 clips — all ten languages, both English styles, numbers 1, 11, 69, 90 — fetched as `audio/wav` and decoded by the browser's own decoder: mono, 22050 Hz, durations within 20 ms of the manifest, peak amplitude 0.30–1.00, none silent.
- Five clips played through `HTMLAudioElement` to `ended`, in wall-clock time matching their length (`en/cheeky/69.wav`, a 4107 ms clip, ended at 4203 ms).
- The shipped `PTBingoCaller`, forced offline, reported `offline(forced)` → `complete(offline)` for 11 en-GB clean, 69 en-GB cheeky, 90 ja-JP and 1 zh-CN.
- Two calls in a row (7 then 8, fr-FR): one `complete`, for 8. The superseded call did not resume.
- A blocked file produced exactly one `error(offline-media-error)` and no retry.
- 50 audio requests, none non-200; the only console error was the request aborted on purpose.

This says the files are real audio that this browser can decode and play from
this origin under this CSP. It says nothing about a sound card, an HDMI cable or
a TV — headless Chromium has no audio device.

## Reproducible browser and Pi acceptance

1. Record app revision, image version, Chromium version, TV model/input and whether TV was powered on before or after Pi boot. Record output from the existing OS audio check separately. Do not infer successful HDMI playback from a resolved browser promise.
2. Inspect `speechSynthesis.getVoices().map(v => ({lang:v.lang, local:v.localService}))` initially and after `voiceschanged`. Record the lists; do not infer missing voices solely from silence.
3. Open `/player/?screen=SCREEN`, enable Bingo and voice from the authenticated dashboard. On an existing game, reload and confirm zero speech. Call 11 and 69 in clean and cheeky style. Listen to exact phrases once. Check console `[bingo-audio]` and `window.ptBingoAudioStatus` for selected path and reason.
4. Disconnect internet while retaining local Pi access. Open `/player/?screen=SCREEN&bingoAudio=offline`. Call 1, 11, 69 and 90; hear each once. Repeat with every screen language. Confirm all WAV requests go only to the Pi and return decodable audio. The asset matrix on the card itself is checked by the image build, and can be re-checked on a running Pi from a checkout with `node scripts/verify-bingo-audio.mjs /opt/pitchtribe/app/public/player/bingo-audio`.
5. Call two numbers rapidly. Only the newest may continue. While speaking, separately mute, undo, reset and leave takeover. No old call may resume. Repeated manifest/SSE snapshots must not repeat a call.
6. Block one WAV request: the caller must show “Caller audio unavailable. Read the number on screen.” No repeated retry or stale call. Restore the file and call a new number; the warning must clear.
7. In a fresh browser profile with autoplay blocked, confirm `NotAllowedError` is visible in diagnostic state and the same error message appears. Verify normal kiosk launch policy permits local audio without adding guest/admin access. Do not treat autoplay denial as missing voices.
8. Repeat normal and forced offline paths after TV hotplug, reboot, and network reconnect. Confirm older pending calls do not play on reconnect. Compare native OS test tone with browser WAV playback to distinguish routing from speech failure.

Pass requires observed audible output, exact language/style, no duplicate or stale speech, and clear failure indication. Attach actual outcomes and logs to the issue. The mock suite alone does not satisfy hardware acceptance.
