# Packaged Bingo caller audio — where these files come from

990 WAV clips: every number a Bingo caller can call, in every screen language,
ready to play with no internet and no browser voice. The player falls back to
them when `speechSynthesis` has no usable local voice, errors before speaking,
or never starts (PIT-405). `?bingoAudio=offline` plays them exclusively.

## Layout

    {lang}/{style}/{n}.wav        n = 1..90

| Language | Dir | Styles | Clips |
| --- | --- | --- | --- |
| English (en-GB) | `en/` | `clean`, `cheeky` | 180 |
| French (fr-FR) | `fr/` | `clean` | 90 |
| Spanish (es-ES) | `es/` | `clean` | 90 |
| German (de-DE) | `de/` | `clean` | 90 |
| Italian (it-IT) | `it/` | `clean` | 90 |
| Portuguese (pt-PT) | `pt/` | `clean` | 90 |
| Polish (pl-PL) | `pl/` | `clean` | 90 |
| Russian (ru-RU) | `ru/` | `clean` | 90 |
| Mandarin Chinese (zh-CN) | `zh/` | `clean` | 90 |
| Japanese (ja-JP) | `ja/` | `clean` | 90 |

English is the only language with two styles, because it is the only language
whose words differ between them — `69. Either way up. 69.` against `69. Your
place or mine?. 69.`. The other nine hear the number twice in their own
language, which is what the shared phrase table says they hear. `audioPath()`
in `app/public/shared/bingo-caller.js` maps any non-English `cheeky` request to
that language's `clean` directory, so nothing 404s.

**No language is spoken by an English voice.** Every clip was synthesised by the
voice pinned to its own language, and the check below fails the build if that
ever stops being true. Japanese and Mandarin in particular are really Japanese
and Mandarin: espeak-ng reads the numerals in-language (69 → ろくじゅうきゅう
*roku-juu-kyuu*, 六十九 *liù shí jiǔ*), which is why it was chosen over voice
sets that would have needed English substituted for those two.

## Voice and tool provenance

| | |
| --- | --- |
| Synthesiser | **eSpeak NG 1.52.0**, run offline as a subprocess |
| Debian package | `espeak-ng` 1.52.0+dfsg-5 (`apt-get install espeak-ng`) |
| Voices | `en-gb`, `fr-fr`, `es`, `de`, `it`, `pt`, `pl`, `ru`, `cmn`, `ja` — all shipped in `espeak-ng-data`, no third-party voice downloads |
| Rate | 150 words/minute (espeak-ng's default is 175; a caller speaks deliberately) |
| Format | WAV, PCM signed 16-bit little-endian, mono, 22050 Hz — espeak-ng's native output rate, so nothing is resampled |
| Post-processing | trailing silence trimmed to 80 ms; no gain, filtering or resampling |
| Words | `PTBingoCalls.phrase()` from `app/public/shared/bingo-calls.js`, the same table the browser voice reads |
| Total | 990 files, 99.9 MiB, longest clip 4638 ms (`en/clean/22.wav`) |

The exact per-file text, voice, byte count, duration, peak amplitude and SHA-256
are recorded in `manifest.json`.

### Licensing

eSpeak NG is GPL-3.0-or-later, and so is the phoneme and dictionary data in
`espeak-ng-data`. Neither is redistributed here: **no part of espeak-ng ships in
this repository or in the Pi image** — only audio it generated on a build
machine. Synthesised waveforms are program output rather than a copy or a
derived form of the program's code or data, and the GPL does not reach a
program's output unless the output incorporates significant parts of the
program itself (GNU GPL FAQ, *"Is the output of a GPL program covered by the
GPL?"*). Formant-synthesised speech does not. That is the basis on which these
clips are treated as freely distributable with PitchTribe.

This is an engineering reading recorded so the decision is reviewable, not legal
advice. If the project would rather not rely on it, swapping in a commercially
licensed voice means re-running the generator against that voice and committing
the new bank and manifest — the paths, the verifier and the player need no
change, but every hash in `manifest.json` will differ.

## Regenerating

    apt-get install espeak-ng          # 1.52.x
    node scripts/build-bingo-audio.mjs

The build is deterministic: the same espeak-ng version and voices produce
byte-identical files, so `node scripts/build-bingo-audio.mjs --check`
regenerates into a temporary directory and fails if the committed bank has
drifted from what the generator would write today. It takes about 16 seconds.

A different espeak-ng version is refused rather than silently producing a bank
whose hashes no longer match the manifest; `PT_ESPEAK_ALLOW_VERSION=1` overrides
that, and then the whole bank and manifest must be regenerated and committed
together.

## What is checked, and what is not

`node scripts/verify-bingo-audio.mjs [bank-dir]` needs nothing but Node — no
synthesiser — so it runs in app CI, in image validation, and on a Pi against
`/opt/pitchtribe/app/public/player/bingo-audio`. It fails on a missing or extra
file, a file whose SHA-256 or length has drifted, a clip that is not mono
22050 Hz 16-bit PCM, a duration outside 400–8000 ms, a clip that is silent, a
manifest whose words disagree with the phrase table, and a language spoken by
another language's voice.

What it cannot check is whether a clubhouse hears anything. That needs the
hardware acceptance steps in `docs/bench/pit-405-offline-caller.md`: audio out
of the right socket, into the right TV input, at the right volume.
