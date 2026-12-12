#!/usr/bin/env node
/* Checks the packaged Bingo caller audio bank, without a synthesiser.

   The caller falls back to these files when the browser has no usable voice, so
   a hole in the bank is a silent clubhouse — and the failure mode that matters
   is not a corrupt file, it is a *plausible* file: English in the ja/ directory,
   or a clip that is 90 kB of silence. Both read as present to `ls` and to a
   file-count check, so this checks the words and the waveform too.

   Run against a source tree or against an installed app:
     node scripts/verify-bingo-audio.mjs
     node scripts/verify-bingo-audio.mjs /opt/pitchtribe/app/public/player/bingo-audio

   Needs nothing but Node, so it runs in app CI, in image validation, and on a
   Pi after install. */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bankDir = path.resolve(process.argv[2] || path.join(repoRoot, 'app/public/player/bingo-audio'));

/* Read the phrase table that sits beside the bank being checked — for an
   installed app that is the installed table, not this checkout's. Checking an
   installed Pi against a newer source tree would compare the wrong two things
   and call a correct bank wrong. */
const sharedDir = fs.existsSync(path.join(bankDir, '../../shared/bingo-calls.js'))
  ? path.resolve(bankDir, '../../shared')
  : path.join(repoRoot, 'app/public/shared');
const calls = require(path.join(sharedDir, 'bingo-calls.js'));
const i18n = require(path.join(sharedDir, 'i18n.js'));

/* The contract the player's audioPath() builds URLs against: ten screen
   languages, English in both styles, the rest in clean, 1..90. */
const LANGS = ['en', 'fr', 'es', 'de', 'it', 'pt', 'pl', 'ru', 'zh', 'ja'];
const EXPECTED_FILES = 990;
const SAMPLE_RATE = 22050;
const MIN_MS = 400;
const MAX_MS = 8000;
const MIN_PEAK = 1000;

const errors = [];
const fail = (msg) => errors.push(msg);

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
      if (body + size > buf.length) throw new Error(`data chunk claims ${size} bytes, file holds ${buf.length - body}`);
      data = buf.subarray(body, body + size);
    }
    off = body + size + (size % 2);
  }
  if (!fmt) throw new Error('no fmt chunk');
  if (!data) throw new Error('no data chunk');
  return { fmt, data };
}

function peakOf(data) {
  let peak = 0;
  for (let i = 0; i + 1 < data.length; i += 2) {
    const v = Math.abs(data.readInt16LE(i));
    if (v > peak) peak = v;
  }
  return peak;
}

function walk(dir, prefix = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), rel));
    else out.push(rel);
  }
  return out;
}

/* The locale the player will ask for, taken from the language list rather than
   restated here, so a locale renamed in i18n.js shows up as a mismatch. */
function localeFor(lang) {
  const entry = i18n.LANGUAGES.find((l) => l.code === lang);
  return entry ? entry.locale : null;
}

function expectedMatrix() {
  const want = new Map();
  for (const lang of LANGS) {
    const locale = localeFor(lang);
    for (const style of lang === 'en' ? ['clean', 'cheeky'] : ['clean']) {
      for (let n = 1; n <= 90; n++) {
        want.set(`${lang}/${style}/${n}.wav`, { lang, locale, style, number: n });
      }
    }
  }
  return want;
}

function main() {
  if (!fs.existsSync(bankDir)) {
    console.error(`no Bingo audio bank at ${bankDir}`);
    process.exit(1);
  }
  const manifestPath = path.join(bankDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.error(`no manifest.json in ${bankDir} — the bank has no provenance to check against`);
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const { audio, generator } = manifest;
  if (!generator?.tool || !generator?.version) fail('manifest records no synthesiser tool and version');
  if (audio?.codec !== 'pcm_s16le' || audio?.sampleRate !== SAMPLE_RATE || audio?.channels !== 1) {
    fail(`manifest declares ${JSON.stringify(audio)}, expected mono ${SAMPLE_RATE}Hz pcm_s16le`);
  }

  const want = expectedMatrix();
  const byPath = new Map();
  for (const f of manifest.files || []) {
    if (byPath.has(f.path)) fail(`manifest lists ${f.path} twice`);
    byPath.set(f.path, f);
  }

  if (byPath.size !== EXPECTED_FILES) fail(`manifest lists ${byPath.size} clips, expected ${EXPECTED_FILES}`);
  for (const p of want.keys()) if (!byPath.has(p)) fail(`manifest is missing ${p}`);
  for (const p of byPath.keys()) if (!want.has(p)) fail(`manifest lists ${p}, which is not in the contract`);

  /* Nothing in the directory that the manifest does not vouch for, either. */
  const onDisk = walk(bankDir).filter((p) => p !== 'manifest.json' && p !== 'PROVENANCE.md');
  const diskSet = new Set(onDisk);
  for (const p of want.keys()) if (!diskSet.has(p)) fail(`bank is missing the file ${p}`);
  for (const p of onDisk) if (!want.has(p)) fail(`bank holds an unexpected file ${p}`);

  let bytes = 0;
  let longest = 0;
  const perLang = new Map();
  for (const [rel, spec] of want) {
    const entry = byPath.get(rel);
    const file = path.join(bankDir, rel);
    if (!entry || !fs.existsSync(file)) continue; // already reported

    /* The words. An en clip in a ja directory is the failure this is here for. */
    const expectedText = calls.phrase(spec.number, spec.locale, spec.style);
    if (entry.text !== expectedText) {
      fail(`${rel}: manifest says ${JSON.stringify(entry.text)}, phrase table says ${JSON.stringify(expectedText)}`);
    }
    if (entry.lang !== spec.lang || entry.style !== spec.style || entry.number !== spec.number) {
      fail(`${rel}: manifest entry describes ${entry.lang}/${entry.style}/${entry.number}`);
    }
    if (entry.locale !== spec.locale) {
      fail(`${rel}: manifest locale ${entry.locale} is not the screen locale ${spec.locale}`);
    }
    const langVoices = manifest.languages?.find((l) => l.lang === spec.lang);
    if (!langVoices) fail(`${rel}: manifest names no voice for ${spec.lang}`);
    else if (entry.voice !== langVoices.voice) {
      fail(`${rel}: spoken by ${entry.voice}, but ${spec.lang} is pinned to ${langVoices.voice}`);
    }

    const buf = fs.readFileSync(file);
    bytes += buf.length;
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (sha !== entry.sha256) fail(`${rel}: sha256 ${sha} does not match the manifest`);
    if (buf.length !== entry.bytes) fail(`${rel}: ${buf.length} bytes, manifest says ${entry.bytes}`);

    let wav;
    try {
      wav = parseWav(buf);
    } catch (err) {
      fail(`${rel}: ${err.message}`);
      continue;
    }
    const { fmt, data } = wav;
    if (fmt.format !== 1 || fmt.channels !== 1 || fmt.bitsPerSample !== 16 || fmt.sampleRate !== SAMPLE_RATE) {
      fail(
        `${rel}: ${fmt.channels}ch ${fmt.sampleRate}Hz ${fmt.bitsPerSample}-bit format ${fmt.format}, ` +
          `expected 1ch ${SAMPLE_RATE}Hz 16-bit PCM`,
      );
    }
    const samples = Math.floor(data.length / 2);
    if (samples !== entry.samples) fail(`${rel}: ${samples} samples, manifest says ${entry.samples}`);
    const ms = Math.round((samples / SAMPLE_RATE) * 1000);
    if (ms < MIN_MS || ms > MAX_MS) fail(`${rel}: ${ms}ms is outside ${MIN_MS}–${MAX_MS}ms`);
    if (ms > longest) longest = ms;

    /* A clip of the right length, the right format and the right name can still
       be silence, and silence is indistinguishable from a broken caller in a
       noisy room. */
    const peak = peakOf(data);
    if (peak < MIN_PEAK) fail(`${rel}: peak amplitude ${peak} — the clip is silent`);

    perLang.set(spec.lang, (perLang.get(spec.lang) || 0) + 1);
  }

  if (errors.length) {
    console.error(`Bingo audio bank check FAILED (${errors.length} problem${errors.length === 1 ? '' : 's'}):`);
    for (const e of errors.slice(0, 50)) console.error(`  - ${e}`);
    if (errors.length > 50) console.error(`  … and ${errors.length - 50} more`);
    process.exit(1);
  }

  const counts = LANGS.map((l) => `${l}:${perLang.get(l) || 0}`).join(' ');
  console.log(
    `Bingo audio bank OK at ${bankDir} — ${EXPECTED_FILES} clips, ${(bytes / 1024 / 1024).toFixed(1)} MiB, ` +
      `longest ${longest}ms, ${generator.tool} ${generator.version}\n  ${counts}`,
  );
}

main();
