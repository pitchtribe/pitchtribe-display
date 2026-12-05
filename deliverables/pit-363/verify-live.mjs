import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const base = process.env.CPFA_BINGO_PREVIEW_URL || 'https://bingo.cpfa.pitchtribe.co.uk';
const resolveIp = process.env.CPFA_BINGO_RESOLVE_IP;
const evidenceDir = resolve('evidence');
await mkdir(evidenceDir, { recursive: true });

const launchArgs = resolveIp
  ? [`--host-resolver-rules=MAP bingo.cpfa.pitchtribe.co.uk ${resolveIp}`]
  : [];
const browser = await chromium.launch({ headless: true, args: launchArgs });
const results = [];

async function checkPage(path, name, viewport) {
  const page = await browser.newPage({ viewport, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
  const consoleErrors = [];
  const failedRequests = [];
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('requestfailed', request => failedRequests.push(`${request.url()}: ${request.failure()?.errorText}`));

  const response = await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
  const title = await page.title();
  const h1 = (await page.locator('h1').innerText()).replace(/\s+/g, ' ').trim();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  const downloadLinks = await page.locator('a[download], a[href$=".ics"]').count();
  const navTargets = await page.locator('nav a').evaluateAll(links => links.map(link => link.getAttribute('href')));
  const bodyText = await page.locator('body').innerText();
  const actualViewport = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));

  await page.screenshot({ path: `${evidenceDir}/${name}.png`, fullPage: true });

  await page.keyboard.press('Tab');
  const firstFocus = await page.evaluate(() => ({
    text: document.activeElement?.textContent?.trim(),
    href: document.activeElement?.getAttribute?.('href')
  }));

  results.push({
    name,
    url: `${base}${path}`,
    viewport,
    actualViewport,
    status: response?.status(),
    title,
    h1,
    overflow,
    downloadLinks,
    navTargets,
    hasAddress: bodyText.includes('Upper Caldecote Pavilion, Harvey Close, Upper Caldecote, SG18 9BQ'),
    hasFirstNight: bodyText.includes('Friday 11 December 2026'),
    firstFocus,
    consoleErrors,
    failedRequests
  });
  await page.close();
}

try {
  await checkPage('/', 'desktop-home-1440', { width: 1440, height: 1100 });
  await checkPage('/calendar.html', 'desktop-calendar-1440', { width: 1440, height: 1100 });
  await checkPage('/', 'mobile-home-390', { width: 390, height: 844 });
  await checkPage('/calendar.html', 'mobile-calendar-390', { width: 390, height: 844 });
} finally {
  await browser.close();
}

const failures = results.flatMap(result => {
  const messages = [];
  if (result.status !== 200) messages.push(`${result.name}: HTTP ${result.status}`);
  if (result.actualViewport.width !== result.viewport.width || result.actualViewport.height !== result.viewport.height) messages.push(`${result.name}: requested viewport was not applied`);
  if (result.overflow) messages.push(`${result.name}: horizontal overflow`);
  if (result.downloadLinks !== 0) messages.push(`${result.name}: unverified calendar download present`);
  if (!result.hasAddress) messages.push(`${result.name}: confirmed venue address missing from rendered page`);
  if (!result.hasFirstNight) messages.push(`${result.name}: confirmed first-night date missing from rendered page`);
  if (result.consoleErrors.length) messages.push(`${result.name}: console errors: ${result.consoleErrors.join('; ')}`);
  if (result.failedRequests.length) messages.push(`${result.name}: failed requests: ${result.failedRequests.join('; ')}`);
  if (result.firstFocus.href !== '#main-content') messages.push(`${result.name}: skip link was not the first keyboard focus`);
  return messages;
});

const report = {
  generatedAt: new Date().toISOString(),
  base,
  result: failures.length ? 'FAIL' : 'PASS',
  failures,
  pages: results
};
await writeFile(`${evidenceDir}/browser-results.json`, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (failures.length) process.exitCode = 1;
