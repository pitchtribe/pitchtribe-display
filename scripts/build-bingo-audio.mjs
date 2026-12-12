#!/usr/bin/env node
/* Builds the packaged Bingo caller audio bank.

   A clubhouse Pi has no internet to lean on and, on at least one TV, no usable
   browser voice either (PIT-405). So every call the caller can make is
   synthesised here, once, at build time, and shipped with the app:

     app/public/player/bingo-audio/{lang}/{style}/{n}.wav   n = 1..90

   English gets both styles, because the words differ ("69. Either way up. 69."
   against "69. Your place or mine? 69."). The other nine screen languages hear
   the number twice, which is what the shared phrase table already says they
   should hear, so the words come from that table rather than from a second copy
   of the rules kept in step by hand.

   The synthesiser is espeak-ng, run as a subprocess. It is offline, it is
   deterministic — the same version and voice give byte-identical audio — and it
   covers all ten screen languages including Japanese and Mandarin, which is the
   reason it was chosen over the voices that would have needed English
   substituted for those two. No locale is allowed to fall back to English: a
   missing voice, or a voice that produces no phonemes for the words, fails the
   build.

   Usage:
     node scripts/build-bingo-audio.mjs            # write the bank + manifest
     node scripts/build-bingo-audio.mjs --check    # regenerate into a temp dir
                                                   # and diff against the bank

   Needs espeak-ng 1.52.x on PATH (`apt-get install espeak-ng`), or
   ESPEAK_NG_BIN pointing at the binary. PT_ESPEAK_ALLOW_VERSION=1 relaxes the
   version check, which will change the audio and so the manifest hashes. */

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const calls = require(path.join(repoRoot, 'app/public/shared/bingo-calls.js'));

const BANK_DIR = path.join(repoRoot, 'app/public/player/bingo-audio');
const MANIFEST = path.join(BANK_DIR, 'manifest.json');

/* The ten screen languages, their BCP-47 locale as the player uses it, and the
   espeak-ng voice that speaks it. en-gb is deliberate: the English calls are
   the British club caller's, and an American voice reading "Two fat ladies" is
   not the same thing. zh is Mandarin (espeak-ng calls it cmn). */
const VOICES = [
  { lang: 'en', locale: 'en-GB', voice: 'en-gb', styles: ['clean', 'cheeky'] },
  { lang: 'fr', locale: 'fr-FR', voice: 'fr-fr', styles: ['clean'] },
  { lang: 'es', locale: 'es-ES', voice: 'es', styles: ['clean'] },
  { lang: 'de', locale: 'de-DE', voice: 'de', styles: ['clean'] },
  { lang: 'it', locale: 'it-IT', voice: 'it', styles: ['clean'] },
  { lang: 'pt', locale: 'pt-PT', voice: 'pt', styles: ['clean'] },
  { lang: 'pl', locale: 'pl-PL', voice: 'pl', styles: ['clean'] },
  { lang: 'ru', locale: 'ru-RU', voice: 'ru', styles: ['clean'] },
  { lang: 'zh', locale: 'zh-CN', voice: 'cmn', styles: ['clean'] },
  { lang: 'ja', locale: 'ja-JP', voice: 'ja', styles: ['clean'] },
];

/* A caller speaks deliberately — the room is writing the number down. 150 words
   a minute against espeak-ng's default 175. Changing this changes every hash. */
const WORDS_PER_MINUTE = 150;
const SAMPLE_RATE = 22050;
const EXPECTED_VERSION = /^1\.52\./;
/* espeak-ng pads about 0.4s of silence onto the end of every clip. The caller
   waits for `ended` before it treats a call as said, so that padding is 0.4s of
   nothing on screen, 990 times over. Keep a short tail so the last consonant is
   not clipped and drop the rest. */
const TAIL_SILENCE_MS = 80;
const SILENCE_FLOOR = 200; // out of 32767; espeak's "silence" is not pure zero

const espeak = process.env.ESPEAK_NG_BIN || 'espeak-ng';

function run(args, input) {
  const res = spawnSync(espeak, args, { input: Buffer.from(input, 'utf8'), maxBuffer: 64 * 1024 * 1024 });
  if (res.error) throw new Error(`cannot run ${espeak}: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(`${espeak} ${args.join(' ')} exited ${res.status}: ${res.stderr.toString().trim()}`);
  }
  return res;
}

function espeakVersion() {
  const out = run(['--version'], '').stdout.toString();
  const m = out.match(/eSpeak NG text-to-speech:\s*(\S+)/);
  if (!m) throw new Error(`cannot read espeak-ng version from: ${out.trim()}`);
  return m[1];
}

/* Fail loudly rather than quietly shipping English in a Japanese directory. */
function assertVoicesAvailable() {
  const listed = new Set();
  for (const line of run(['--voices'], '').stdout.toString().split('\n').slice(1)) {
    const name = line.trim().split(/\s+/)[1];
    if (name) listed.add(name);
  }
  const missing = VOICES.filter((v) => !listed.has(v.voice));
  if (missing.length) {
    throw new Error(
      `espeak-ng has no voice for: ${missing.map((v) => `${v.lang} (wanted ${v.voice})`).join(', ')}. ` +
        'Install the full espeak-ng data package. Do not substitute English.',
    );
  }
}

/* An installed voice can still be a voice that says nothing useful — an
   unsupported script comes back with no phonemes at all. Check the words we are
   actually about to speak, not just that the voice file exists. */
function assertSpeakable(voice, text, label) {
  const phonemes = run(['-v', voice, '-q', '-x', '--stdin'], text).stdout.toString().trim();
  if (!phonemes) throw new Error(`${label}: voice ${voice} produced no phonemes for ${JSON.stringify(text)}`);
  return phonemes;
}

function parseWav(buf) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('not a RIFF/WAVE file');
  }
  let fmt = null;
  let data = null;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bitsPerSample: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      data = buf.subarray(body, Math.min(body + size, buf.length));
    }
    off = body + size + (size % 2);
  }
  if (!fmt || !data) throw new Error('WAV has no fmt or data chunk');
  return { fmt, data };
}

function writeWav(samples) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}

/* Trim the trailing pad, keeping TAIL_SILENCE_MS, and report the peak so a
   clip that came out silent cannot pass as audio. */
function trimTail(data) {
  const count = Math.floor(data.length / 2);
  let peak = 0;
  let last = -1;
  for (let i = 0; i < count; i++) {
    const v = Math.abs(data.readInt16LE(i * 2));
    if (v > peak) peak = v;
    if (v >= SILENCE_FLOOR) last = i;
  }
  if (last < 0) return { samples: data.subarray(0, 0), peak };
  const keep = Math.min(count, last + 1 + Math.round((TAIL_SILENCE_MS / 1000) * SAMPLE_RATE));
  return { samples: data.subarray(0, keep * 2), peak };
}

/* Via a file, not a pipe: espeak-ng seeks back over its own WAV header to
   patch the chunk lengths once it knows them, and a pipe cannot be seeked. */
function synth(voice, text, label, scratch) {
  run(['-v', voice, '-s', String(WORDS_PER_MINUTE), '-w', scratch, '--stdin'], text);
  const { fmt, data } = parseWav(fs.readFileSync(scratch));
  if (fmt.format !== 1 || fmt.channels !== 1 || fmt.bitsPerSample !== 16 || fmt.sampleRate !== SAMPLE_RATE) {
    throw new Error(
      `${label}: espeak-ng gave ${fmt.channels}ch ${fmt.sampleRate}Hz ${fmt.bitsPerSample}-bit format ${fmt.format}, ` +
        `expected 1ch ${SAMPLE_RATE}Hz 16-bit PCM`,
    );
  }
  const { samples, peak } = trimTail(data);
  if (peak < 1000) throw new Error(`${label}: synthesised clip is silent (peak ${peak})`);
  if (samples.length === 0) throw new Error(`${label}: synthesised clip is empty`);
  return { wav: writeWav(samples), samples: samples.length / 2, peak };
}

/* Every clip the bank is meant to contain, with the words it must say. The
   words come from the shared table the browser voice reads, so the packaged
   call and the spoken call cannot drift apart. */
export function plan() {
  const entries = [];
  for (const { lang, locale, voice, styles } of VOICES) {
    for (const style of styles) {
      for (let n = 1; n <= 90; n++) {
        entries.push({
          path: `${lang}/${style}/${n}.wav`,
          lang,
          locale,
          style,
          voice,
          number: n,
          text: calls.phrase(n, locale, style),
        });
      }
    }
  }
  return entries;
}

function build(outDir) {
  const version = espeakVersion();
  if (!EXPECTED_VERSION.test(version) && process.env.PT_ESPEAK_ALLOW_VERSION !== '1') {
    throw new Error(
      `espeak-ng ${version} is not 1.52.x. The bank's hashes are tied to the synthesiser version; ` +
        'install 1.52.x or set PT_ESPEAK_ALLOW_VERSION=1 and regenerate the whole bank.',
    );
  }
  assertVoicesAvailable();

  const entries = plan();
  /* One phoneme probe per language is enough to catch a voice that cannot read
     the script at all, and 990 probes would double the build. */
  for (const { lang, voice, text, path: rel } of entries.filter((e) => e.number === 69)) {
    assertSpeakable(voice, text, `${lang} (${rel})`);
  }

  const files = [];
  let bytes = 0;
  let longest = { ms: 0, path: null };
  const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-bingo-synth-'));
  const scratch = path.join(scratchDir, 'clip.wav');
  for (const entry of entries) {
    const dest = path.join(outDir, entry.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const { wav, samples, peak } = synth(entry.voice, entry.text, entry.path, scratch);
    fs.writeFileSync(dest, wav);
    const durationMs = Math.round((samples / SAMPLE_RATE) * 1000);
    if (durationMs > longest.ms) longest = { ms: durationMs, path: entry.path };
    bytes += wav.length;
    files.push({
      path: entry.path,
      lang: entry.lang,
      locale: entry.locale,
      style: entry.style,
      number: entry.number,
      voice: entry.voice,
      text: entry.text,
      bytes: wav.length,
      samples,
      durationMs,
      peak,
      sha256: crypto.createHash('sha256').update(wav).digest('hex'),
    });
    if (files.length % 100 === 0) process.stderr.write(`  ${files.length}/${entries.length}\n`);
  }
  fs.rmSync(scratchDir, { recursive: true, force: true });

  const manifest = {
    /* Bump when the audio itself changes, so a stale bank on a Pi is visible. */
    schema: 1,
    generator: {
      script: 'scripts/build-bingo-audio.mjs',
      tool: 'espeak-ng',
      version,
      install: 'apt-get install espeak-ng',
      license: 'GPL-3.0-or-later (synthesiser); see app/public/player/bingo-audio/PROVENANCE.md',
      wordsPerMinute: WORDS_PER_MINUTE,
      tailSilenceMs: TAIL_SILENCE_MS,
      phraseSource: 'app/public/shared/bingo-calls.js',
    },
    audio: { container: 'wav', codec: 'pcm_s16le', sampleRate: SAMPLE_RATE, channels: 1, bitsPerSample: 16 },
    languages: VOICES.map(({ lang, locale, voice, styles }) => ({ lang, locale, voice, styles })),
    totals: { files: files.length, bytes, longestMs: longest.ms, longestPath: longest.path },
    files,
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

function main() {
  const check = process.argv.includes('--check');
  if (check) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-bingo-audio-'));
    try {
      const fresh = build(tmp);
      const current = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
      const freshBy = new Map(fresh.files.map((f) => [f.path, f.sha256]));
      const currentBy = new Map(current.files.map((f) => [f.path, f.sha256]));
      const drift = [];
      for (const [p, sha] of freshBy) {
        if (currentBy.get(p) !== sha) drift.push(p);
      }
      for (const p of currentBy.keys()) if (!freshBy.has(p)) drift.push(p);
      if (drift.length) {
        console.error(`bank does not match a fresh build (${drift.length} files), e.g. ${drift.slice(0, 5).join(', ')}`);
        process.exit(1);
      }
      console.log(`bank matches a fresh espeak-ng ${fresh.generator.version} build (${fresh.totals.files} files)`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    return;
  }
  fs.rmSync(BANK_DIR, { recursive: true, force: true });
  fs.mkdirSync(BANK_DIR, { recursive: true });
  const manifest = build(BANK_DIR);
  const mib = (manifest.totals.bytes / 1024 / 1024).toFixed(1);
  console.log(
    `wrote ${manifest.totals.files} clips, ${mib} MiB, longest ${manifest.totals.longestMs}ms ` +
      `(${manifest.totals.longestPath}), espeak-ng ${manifest.generator.version}`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
