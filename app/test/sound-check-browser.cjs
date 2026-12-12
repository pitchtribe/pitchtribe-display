'use strict';
/* Run with Playwright available on NODE_PATH: node app/test/sound-check-browser.cjs
   (same convention as admin-browser.cjs — not part of `npm test`, because CI has
   no browser.)

   Drives /player/sound-check.html in a real Chromium against the real app
   server, under the real player CSP and the kiosk's own autoplay flag. It
   proves the page runs at all — the CSP for /player sets no script-src, so an
   inline script or style here would be silently blocked and the page would do
   nothing — and that each step reaches a verdict.

   It cannot prove audible output. Headless Chromium has no sound card, and the
   "did you hear it?" answers below are clicked by this script, not by a room. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../lib/app');

const KIOSK_AUTOPLAY = '--autoplay-policy=no-user-gesture-required';
/* Set SOUND_CHECK_OUT=dir to also write a screenshot of each verdict. */
const OUT = process.env.SOUND_CHECK_OUT || '';

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-sound-check-'));
  const offline = async () => ({ ok: false, status: 503, json: async () => ({}), text: async () => '' });
  const ctx = createApp({ dataDir: dir, feedsFetch: offline, log: () => {} });
  const server = await new Promise((resolve) => { const s = ctx.app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const url = base + '/player/sound-check.html';
  let browser;
  const results = [];

  function watch(page) {
    const problems = [];
    page.on('pageerror', (err) => problems.push('pageerror: ' + err.message));
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      // A blocked clip in the 404 case logs its own failed request; that is the test.
      if (/404|Failed to load resource/.test(msg.text())) return;
      problems.push('console: ' + msg.text());
    });
    return problems;
  }

  const verdict = (page) => page.evaluate(() => ({
    owner: document.querySelector('#verdict').dataset.owner,
    title: document.querySelector('.verdict-title').textContent,
    summary: document.querySelector('.verdict-summary').textContent,
    actions: [...document.querySelectorAll('.verdict-actions li')].map((li) => li.textContent),
    report: document.querySelector('#report').textContent,
  }));
  const machine = (page, key) => page.evaluate(
    (k) => {
      const el = document.querySelector('[data-machine="' + k + '"]');
      return { state: el.dataset.state || 'none', text: el.textContent };
    }, key);

  async function shot(page, name) {
    if (!OUT) return;
    fs.mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true });
  }

  async function step(page, key) {
    await page.click('[data-run="' + key + '"]');
    await page.waitForFunction(
      (k) => { const el = document.querySelector('[data-machine="' + k + '"]'); return el && el.dataset.state && el.dataset.state !== 'busy'; },
      key, { timeout: 30000 });
    return machine(page, key);
  }

  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', KIOSK_AUTOPLAY],
      // A runner with no system GTK/NSS stack can supply its own binary.
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    });

    /* ---- 1. the card as it should be: the bank installed ---- */
    const page = await browser.newPage();
    const problems = watch(page);
    const audioRequests = [];
    page.on('response', (r) => {
      if (r.url().includes('/bingo-audio/')) audioRequests.push({ url: r.url(), status: r.status(), type: r.headers()['content-type'] });
    });
    await page.goto(url);

    const start = await verdict(page);
    assert.equal(start.owner, 'none', 'a page that has run nothing must not blame anyone');
    assert.match(start.title, /Keep going|Not started/);
    results.push('initial verdict: ' + start.title);

    const tone = await step(page, 'tone');
    assert.equal(tone.state, 'ok', 'the generated tone did not play: ' + tone.text);
    results.push('tone: ' + tone.text);

    await page.click('[data-answer="tone:yes"]');
    const afterTone = await verdict(page);
    assert.match(afterTone.summary, /packaged clip/, 'an audible tone must send you to the clip step');

    const clip = await step(page, 'clip');
    assert.equal(clip.state, 'ok', 'the packaged clip did not play: ' + clip.text);
    assert.match(clip.text, /1 channel\(s\), 22050 Hz, 16-bit/, "the installed format must be read from the file header, not the sound card: " + clip.text);
    assert.match(clip.text, /played to the end in \d+ ms/);
    assert.match(clip.text, /11\. Legs\. 11\./, 'the page must say the words the phrase table gives');
    results.push('clip: ' + clip.text);

    await page.click('[data-answer="clip:yes"]');

    /* Headless Chromium ships no speech voices, which is the same condition the
       clubhouse card is suspected of being in. So this is the real path. */
    const voices = await page.evaluate(() => document.querySelector('[data-voices]').textContent);
    results.push('voices: ' + voices);

    const final = await verdict(page);
    if (/voice list is empty|no speechSynthesis/.test(voices)) {
      assert.equal(final.title, 'Chromium has no voice — the packaged caller is the fix');
      assert.equal(final.owner, 'frontend');
      assert.ok(final.actions.some((a) => /No card or television change is needed/.test(a)));
      results.push('verdict: ' + final.title + ' (' + final.owner + ') — reached without needing step 3');
    } else {
      const speech = await step(page, 'speech');
      results.push('speech: ' + speech.text);
      results.push('verdict: ' + (await verdict(page)).title);
    }

    assert.match(final.report, /PitchTribe sound check/);
    assert.match(final.report, /tone:    ok/);
    assert.match(final.report, /clip:    ok/);
    assert.match(final.report, /heard:   tone = yes/);
    results.push('report block carries the facts and the verdict');
    await shot(page, '1-no-chromium-voice');

    assert.ok(audioRequests.length > 0, 'no clip was ever fetched');
    for (const r of audioRequests) {
      // 206 is the media element's own range request, which is the normal path.
      assert.ok(r.status === 200 || r.status === 206, r.url + ' returned ' + r.status);
      assert.match(r.type || '', /audio\/wav/, r.url + ' served as ' + r.type);
    }
    results.push(audioRequests.length + ' clip request(s), all 200/206 audio/wav (' +
      audioRequests.map((r) => r.status).join(', ') + ')');

    /* ---- 2. the card as the clubhouse actually has it: no bank installed ---- */
    const old = await browser.newPage();
    const oldProblems = watch(old);
    await old.route('**/bingo-audio/**', (route) => route.fulfill({ status: 404, body: 'not here' }));
    await old.goto(url);
    const oldTone = await step(old, 'tone');
    assert.equal(oldTone.state, 'ok');
    await old.click('[data-answer="tone:yes"]');
    const oldClip = await step(old, 'clip');
    assert.equal(oldClip.state, 'bad');
    assert.match(oldClip.text, /Not installed/);
    const oldVerdict = await verdict(old);
    assert.equal(oldVerdict.title, 'This card has no caller audio installed');
    assert.equal(oldVerdict.owner, 'release');
    results.push('404 bank: "' + oldVerdict.title + '" (' + oldVerdict.owner + ')');
    await shot(old, '2-bank-not-installed');
    assert.deepEqual(oldProblems, [], 'errors on the 404 page: ' + oldProblems.join('; '));

    /* ---- 3. a television nobody heard ---- */
    const deaf = await browser.newPage();
    const deafProblems = watch(deaf);
    await deaf.goto(url);
    await step(deaf, 'tone');
    await deaf.click('[data-answer="tone:no"]');
    const deafVerdict = await verdict(deaf);
    assert.equal(deafVerdict.title, 'Sound is not reaching the television');
    assert.equal(deafVerdict.owner, 'embedded');
    assert.ok(deafVerdict.actions.some((a) => a.includes('pitchtribe-audio-check')));
    results.push('tone not heard: "' + deafVerdict.title + '" (' + deafVerdict.owner + ') → pitchtribe-audio-check');
    await shot(deaf, '3-not-reaching-television');
    assert.deepEqual(deafProblems, [], 'errors on the inaudible page: ' + deafProblems.join('; '));

    assert.deepEqual(problems, [], 'errors on the main page: ' + problems.join('; '));

    console.log('sound-check page OK in ' + (await browser.version()));
    results.forEach((r) => console.log('  - ' + r));
  } finally {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((err) => { console.error(err); process.exit(1); });
