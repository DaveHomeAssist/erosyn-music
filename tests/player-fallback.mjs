// SoundCloud player failure state on the Music view, with isolated fixtures.
//
// Nothing here reaches SoundCloud: every request to w.soundcloud.com is answered
// by a local fixture that posts what the real widget posts (checked against the
// live widget on 2026-12-20: a playable track sends {method:"ready"}; a private
// or removed track sends "ready" then "error"), or by nothing at all, or is
// aborted. The page is served with the vercel.json headers, so the fixtures run
// under the real Content Security Policy. Track cards, URLs and copy are not
// touched; the test checks they are the same after every failure.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { chromium } from 'playwright';

const config = JSON.parse(await readFile('vercel.json', 'utf8'));
const rule = (config.headers || []).find((entry) => entry.source === '/(.*)');
const policy = Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]));

const root = process.cwd();
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  for (const [key, value] of Object.entries(policy)) res.setHeader(key, value);
  try {
    const path = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/\/$/, '/index.html'));
    if (!path.startsWith(root + '/')) { res.writeHead(403).end(); return; }
    res.setHeader('Content-Type', types[extname(path)] || 'application/octet-stream');
    res.end(await readFile(path));
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const widget = (methods) => `<!doctype html><meta charset="utf-8"><title>widget fixture</title><p>fixture</p><script>${
  methods.map((method) => `parent.postMessage(JSON.stringify({widgetId:'fixture',method:'${method}',value:null}),'*');`).join('')
}</script>`;
const FIXTURES = { ok: ['ready'], error: ['ready', 'error'], silent: [] };
/* Ready first, then an error a second later, as when playback fails after the widget loads. */
const lateError = `<!doctype html><meta charset="utf-8"><title>widget fixture</title><p>fixture</p><script>parent.postMessage(JSON.stringify({widgetId:'fixture',method:'ready',value:null}),'*');setTimeout(()=>parent.postMessage(JSON.stringify({widgetId:'fixture',method:'error',value:null}),'*'),1000);</script>`;

const deckState = (page) => page.evaluate(() => {
  const $ = (id) => document.getElementById(id);
  return {
    state: $('deck-state').textContent,
    live: $('deck-live').textContent,
    playerHidden: $('deck-player').hidden,
    noticeHidden: $('deck-notice').hidden,
    notice: $('deck-notice').textContent,
    playHidden: $('deck-play').hidden,
    link: $('deck-link').getAttribute('href'),
    focus: document.activeElement && document.activeElement.id,
  };
});

const catalog = (page) => page.evaluate(() => [...document.querySelectorAll('[data-track]')]
  .map((button) => {
    /* "Up next" and "New" badges are existing deck behavior, not card content. */
    const copy = button.cloneNode(true);
    copy.querySelectorAll('.track__badge').forEach((badge) => badge.remove());
    return [button.dataset.title, button.dataset.href, copy.textContent.replace(/\s+/g, ' ').trim()];
  }));

const browser = await chromium.launch();
let checks = 0;
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  /* Per-URL fixture choice, so one page can switch tracks between modes. */
  let modeFor = () => 'ok';
  await context.route('https://w.soundcloud.com/**', (route) => {
    const track = new URL(route.request().url()).searchParams.get('url') || '';
    const mode = modeFor(track);
    if (mode === 'abort') return route.abort();
    return route.fulfill({ contentType: 'text/html', body: mode === 'late' ? lateError : widget(FIXTURES[mode]) });
  });
  await context.route(/github\.io|vercel|insights/, (route) => route.fulfill({ status: 404, body: '' }));

  const open = async () => {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (/Content Security Policy/i.test(message.text())) errors.push(message.text()); });
    await page.clock.install();
    await page.goto(`${origin}/#music`);
    return { page, errors };
  };
  const pick = (page, slug) => page.locator(`[data-href$="/${slug}"]`).click();
  const settle = async (page, ms = 1000) => { await page.waitForTimeout(150); await page.clock.runFor(ms); await page.waitForTimeout(150); };

  // 1. A playable track: loading, then loaded, no notice.
  {
    modeFor = () => 'ok';
    const { page, errors } = await open();
    const before = await catalog(page);
    await pick(page, 'scorcher');
    await page.locator('#deck-play').click();
    assert.equal((await deckState(page)).state, 'Loading player', 'says loading until the widget answers');
    await settle(page);
    const s = await deckState(page);
    assert.equal(s.state, 'Player loaded');
    assert.equal(s.playerHidden, false);
    assert.equal(s.noticeHidden, true);
    assert.match(s.live, /Scorcher loaded in the SoundCloud player/);
    assert.deepEqual(await catalog(page), before);
    assert.deepEqual(errors, []);
    await page.close();
    checks++;
  }

  // 2. The widget reports an error (private or removed track): notice, no "loaded" claim, focus moves to it.
  {
    modeFor = (url) => (url.endsWith('/eroverse-mix') ? 'error' : 'ok');
    const { page, errors } = await open();
    const before = await catalog(page);
    await pick(page, 'eroverse-mix');
    await page.locator('#deck-play').focus();
    await page.keyboard.press('Enter');
    await settle(page);
    const s = await deckState(page);
    assert.equal(s.state, 'Unavailable');
    assert.equal(s.playerHidden, true, 'the empty player is hidden');
    assert.equal(s.noticeHidden, false);
    assert.match(s.notice, /SoundCloud can't play Welcome to the Eroverse here right now/);
    assert.equal(s.live, s.notice, 'the live region announces the same message');
    assert.doesNotMatch(s.live, /loaded/);
    assert.equal(s.focus, 'deck-notice', 'focus moves from the hidden player to the notice');
    assert.equal(s.link, 'https://soundcloud.com/erosynmusic/eroverse-mix', 'the deck link is unchanged');
    assert.equal(await page.locator('#deck-link').isHidden(), true, 'a track that is not on SoundCloud offers no dead link');
    assert.equal(await page.locator('[data-offline]').count(), 3);
    assert.equal(await page.locator('.track__offline').count(), 3, 'each offline card says so');
    assert.equal(await page.locator('a[href$="/eroverse-mix"]:visible, a[href$="/to-the-future-demo-set"]:visible, a[href$="/sap-ag-set-7112025"]:visible').count(), 0);
    assert.deepEqual(await catalog(page), before, 'cards, titles and URLs are unchanged');

    // 3. Picking another track clears the notice and plays it.
    await pick(page, 'dance');
    await settle(page);
    const after = await deckState(page);
    assert.equal(after.state, 'Player loaded');
    assert.equal(after.noticeHidden, true);
    assert.equal(after.playerHidden, false);
    assert.equal(await page.locator('#deck-link').isHidden(), false, 'the SoundCloud link is back for a playable track');
    assert.deepEqual(errors, []);
    await page.close();
    checks += 2;
  }

  // 4. No answer (blocked or never loads): after 15 s the deck says so and offers Play again, which recovers.
  for (const mode of ['silent', 'abort']) {
    let current = mode;
    modeFor = () => current;
    const { page, errors } = await open();
    await pick(page, 'scorcher');
    await page.locator('#deck-play').click();
    await settle(page, 14000);
    assert.equal((await deckState(page)).state, 'Loading player', `${mode}: still waiting at 14 s`);
    await settle(page, 1500);
    const s = await deckState(page);
    assert.equal(s.state, 'No response', `${mode}: gives up after 15 s`);
    assert.equal(s.noticeHidden, false);
    assert.match(s.notice, /didn't respond/);
    assert.equal(s.playHidden, false, `${mode}: Play here is offered again`);
    assert.equal(await page.locator('#deck-player iframe').count(), 0, `${mode}: the timed-out frame is unloaded`);
    current = 'ok';
    await page.locator('#deck-play').click();
    await settle(page);
    const retry = await deckState(page);
    assert.equal(retry.state, 'Player loaded', `${mode}: retry recovers`);
    assert.equal(retry.noticeHidden, true);
    assert.deepEqual(errors, []);
    await page.close();
    checks++;
  }

  // 4b. An error that arrives well after ready still replaces the player, and the frame is unloaded.
  {
    modeFor = () => 'late';
    const { page, errors } = await open();
    await pick(page, 'scorcher');
    await page.locator('#deck-play').click();
    await settle(page, 400);
    assert.equal((await deckState(page)).state, 'Player loaded', 'ready is shown first');
    await settle(page, 1500);
    await page.waitForTimeout(1200);
    const s = await deckState(page);
    assert.equal(s.state, 'Unavailable', 'a late error is still handled');
    assert.equal(s.noticeHidden, false);
    assert.equal(await page.locator('#deck-player iframe').count(), 0, 'the failed frame is unloaded');
    assert.deepEqual(errors, []);
    await page.close();
    checks++;
  }

  // 5. Messages from anywhere but the widget frame are ignored.
  {
    modeFor = () => 'silent';
    const { page, errors } = await open();
    await pick(page, 'scorcher');
    await page.locator('#deck-play').click();
    await settle(page, 200);
    await page.evaluate(() => window.postMessage(JSON.stringify({ method: 'error' }), '*'));
    await settle(page, 500);
    assert.equal((await deckState(page)).state, 'Loading player', 'a same-page message cannot fake an error');
    assert.deepEqual(errors, []);
    await page.close();
    checks++;
  }

  // 6. The notice reads in both themes (WCAG AA 4.5:1 for its text).
  for (const theme of ['dark', 'light']) {
    modeFor = () => 'error';
    const { page } = await open();
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await pick(page, 'eroverse-mix');
    await page.locator('#deck-play').click();
    await settle(page);
    const ratio = await page.evaluate(() => {
      const style = getComputedStyle(document.getElementById('deck-notice'));
      const rgb = (value) => value.match(/[\d.]+/g).slice(0, 3).map(Number);
      const lum = ([r, g, b]) => [r, g, b].map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; })
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
      const [a, b] = [lum(rgb(style.color)), lum(rgb(style.backgroundColor))].sort((x, y) => y - x);
      return (a + 0.05) / (b + 0.05);
    });
    assert.ok(ratio >= 4.5, `${theme}: notice contrast ${ratio.toFixed(2)} is below 4.5`);
    await page.close();
    checks++;
  }
  await context.close();
} finally {
  await browser.close();
  server.close();
}
console.log(`PASS player fallback: ${checks} checks (ready, error with focus and recovery, late error after ready, no answer and aborted with retry and unload, spoofed message ignored, contrast in both themes); cards and URLs unchanged`);
