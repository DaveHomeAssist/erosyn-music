// Artist links page: booking copy, Fairly Odd card, icon buttons, ?src= clicks,
// one analytics collector, the red E, and a reduced-motion final state.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { chromium } from 'playwright';

const html = await readFile('links/index.html', 'utf8');
const stub = await readFile('js/vercel-analytics.js', 'utf8');
const motion = await readFile('js/links-motion.js', 'utf8');
const gsap = await readFile('js/vendor/gsap/gsap.min.js', 'utf8');
assert.equal((html.match(/\/_vercel\/insights\/script\.js/g) || []).length, 1, 'one Web Analytics collector');
assert.match(html, /\/js\/vercel-analytics\.js/);
assert.doesNotMatch(stub, /fetch|pageview|insights/);
assert.match(gsap, /3\.15\.1/);
assert.match(motion, /registerPlugin/);
assert.match(motion, /matchMedia/);
assert.match(motion, /prefers-reduced-motion: reduce/);
assert.match(motion, /fromTo/);
assert.match(motion, /drawSVG/);
assert.equal((html.match(/data-click="brew-lot-social-tickets"/g) || []).length, 1);

const root = process.cwd();
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  try {
    const path = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/\/$/, '/index.html'));
    if (!path.startsWith(root + '/')) { res.writeHead(403).end(); return; }
    res.setHeader('Content-Type', types[extname(path)] || 'application/octet-stream');
    res.end(await readFile(path));
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => {
    window.__events = [];
    window.va = (...args) => { window.__events.push(args); };
  });
  const page = await context.newPage();
  await page.goto(origin + '/links/?src=STICKER');
  await page.evaluate(() => {
    document.addEventListener('click', (event) => {
      if (event.target.closest('a')) event.preventDefault();
    }, true);
  });

  const players = page.locator('.players a');
  assert.deepEqual(await players.evaluateAll((nodes) => nodes.map((a) => a.textContent.trim())), ['', '', '']);
  assert.deepEqual(await players.evaluateAll((nodes) => nodes.map((a) => a.getAttribute('title'))), ['Spotify', 'Apple Music', 'SoundCloud']);
  assert.deepEqual(await players.evaluateAll((nodes) => nodes.map((a) => a.getAttribute('data-click'))), ['scorcher-spotify', 'scorcher-appleMusic', 'scorcher-soundcloud']);
  for (const name of ['Play Scorcher on Spotify', 'Play Scorcher on Apple Music', 'Play Scorcher on SoundCloud']) {
    const box = await page.getByRole('link', { name, exact: true }).boundingBox();
    assert.ok(box.width >= 48 && box.height >= 48, `${name} is ${box.width}x${box.height}`);
  }
  const iconArrow = await page.evaluate(() => getComputedStyle(document.querySelector('[data-click="scorcher-spotify"]'), '::after').content);
  assert.equal(iconArrow, 'none');

  const arrows = await page.evaluate(() => ['fairly-odd-vip', 'profile-soundcloud', 'profile-instagram', 'profile-spotify', 'profile-apple-music', 'booking']
    .map((key) => getComputedStyle(document.querySelector(`[data-click="${key}"]`), '::after').content));
  assert.ok(arrows.every((value) => value.includes('↗')), arrows.join(' | '));
  const stacked = await page.evaluate(() => {
    const nav = document.querySelector('.stack');
    const links = [...nav.querySelectorAll('a')];
    const width = nav.getBoundingClientRect().width;
    return {
      labels: links.map((link) => link.textContent.trim()),
      full: links.every((link) => link.getBoundingClientRect().width > width * 0.9),
    };
  });
  assert.deepEqual(stacked.labels, ['Tracks & mixes on SoundCloud', 'Follow on Instagram', 'Listen on Spotify', 'Listen on Apple Music']);
  assert.equal(stacked.full, true);
  assert.equal(await page.getByText('Artist profiles').count(), 0);

  const vip = page.getByRole('link', { name: /A Fairly Odd V\.I\.P\./ });
  assert.equal(await vip.getAttribute('href'), 'https://soundcloud.com/erosynmusic/a-fairly-odd-vip-free-download');
  assert.match(await vip.innerText(), /free download/i);
  assert.match(await vip.locator('img').getAttribute('src'), /a-fairly-odd-vip-256-v01\.webp/);

  const booking = page.getByRole('link', { name: /Booking/ });
  assert.equal(await booking.getAttribute('href'), 'mailto:erosynmusic@gmail.com');
  assert.match(await booking.innerText(), /erosynmusic@gmail\.com/);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await page.getByRole('button', { name: 'Copied' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'erosynmusic@gmail.com');

  await page.getByRole('link', { name: 'Play Scorcher on Spotify' }).click();
  await page.getByRole('link', { name: /Tracks & mixes on SoundCloud/ }).click();
  const events = await page.evaluate(() => window.__events);
  assert.equal(events.length, 2);
  assert.equal(events[0][0], 'event');
  assert.equal(events[0][1].data.destination, 'scorcher-spotify');
  assert.equal(events[0][1].data.src, 'sticker');
  assert.equal(events[1][1].data.destination, 'profile-soundcloud');
  assert.equal(events[1][1].data.src, 'sticker');

  assert.equal(await page.locator('h1').count(), 1);
  assert.equal(await page.getByRole('heading', { level: 1, name: 'Erosyn' }).count(), 1);
  const colors = await page.evaluate(() => ({
    fill: getComputedStyle(document.querySelector('#sigil-fill')).fill,
    letters: getComputedStyle(document.querySelector('.letters')).fill,
  }));
  assert.equal(colors.fill, 'rgb(229, 72, 77)');
  assert.notEqual(colors.letters, colors.fill);
  await page.getByRole('button', { name: /mode/ }).click();
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#sigil-fill')).fill), 'rgb(140, 43, 56)');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('[data-click="profile-soundcloud"]')).color), 'rgb(5, 5, 5)');

  const event = page.getByRole('link', { name: /Brew Lot Social Tickets/ });
  assert.equal(await event.count(), 1);
  assert.equal(await event.getAttribute('href'), 'https://r.shotgun.live/en/events/a-gx-lo-presents-brew-lot-social-w-sukh-knight');
  assert.match(await event.innerText(), /Jan 2, 2027 · Stage 2 · North Miami/i);
  assert.equal(await event.locator('time').getAttribute('datetime'), '2027-01-02');
  await event.focus();
  const eventBox = await event.boundingBox();
  assert.ok(eventBox.height >= 48);
  await event.click();
  const tracked = await page.evaluate(() => window.__events.at(-1)[1].data);
  assert.equal(tracked.destination, 'brew-lot-social-tickets');
  await page.setViewportSize({ width: 320, height: 700 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await context.close();

  const plain = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await plain.addInitScript(() => {
    window.__events = [];
    window.va = (...args) => { window.__events.push(args); };
  });
  const plainPage = await plain.newPage();
  await plainPage.goto(origin + '/links/?src=bad%20value');
  await plainPage.evaluate(() => document.addEventListener('click', (event) => {
    if (event.target.closest('a')) event.preventDefault();
  }, true));
  await plainPage.getByRole('link', { name: /Follow on Instagram/ }).click();
  const dropped = await plainPage.evaluate(() => window.__events[0][1].data);
  assert.equal(dropped.destination, 'profile-instagram');
  assert.equal(dropped.source, 'other');
  assert.equal('src' in dropped, false);
  await plain.close();

  const still = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const stillPage = await still.newPage();
  await stillPage.goto(origin + '/links/');
  await stillPage.waitForTimeout(200);
  const reduced = await stillPage.evaluate(() => {
    const link = document.querySelector('[data-click="booking"]');
    return {
      opacity: getComputedStyle(link).opacity,
      visibility: getComputedStyle(link).visibility,
      trace: getComputedStyle(document.querySelector('#sigil-trace')).opacity,
      fill: getComputedStyle(document.querySelector('#sigil-fill')).opacity,
      motion: window.erosynLinks,
      transform: getComputedStyle(link.closest('.enter')).transform,
    };
  });
  assert.equal(reduced.opacity, '1');
  assert.notEqual(reduced.visibility, 'hidden');
  assert.equal(reduced.trace, '0');
  assert.equal(reduced.fill, '1');
  assert.equal(reduced.motion, undefined);
  assert.ok(reduced.transform === 'none' || reduced.transform === 'matrix(1, 0, 0, 1, 0, 0)', reduced.transform);
  await still.close();

  const off = await browser.newContext({ viewport: { width: 390, height: 844 }, javaScriptEnabled: false });
  const offPage = await off.newPage();
  await offPage.goto(origin + '/links/');
  assert.equal(await offPage.getByRole('link', { name: 'Booking · erosynmusic@gmail.com' }).getAttribute('href'), 'mailto:erosynmusic@gmail.com');
  assert.equal(await offPage.locator('#links-mail-form noscript a').getAttribute('href'), 'mailto:erosynmusic@gmail.com');
  assert.equal(await offPage.locator('.players a').count(), 3);
  const visible = await offPage.evaluate(() => {
    const link = document.querySelector('[data-click="fairly-odd-vip"]');
    const box = link.getBoundingClientRect();
    return getComputedStyle(link).opacity === '1' && box.height > 40 && getComputedStyle(document.querySelector('#sigil-fill')).fill === 'rgb(229, 72, 77)';
  });
  assert.equal(visible, true);
  await off.close();

  const moving = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const movingPage = await moving.newPage();
  await movingPage.goto(origin + '/links/');
  await movingPage.waitForFunction(() => Boolean(window.erosynLinks && window.erosynLinks.timeline));
  await movingPage.waitForTimeout(1200);
  const settled = await movingPage.evaluate(() => ({
    opacity: getComputedStyle(document.querySelector('[data-click="profile-soundcloud"]')).opacity,
    trace: Number(getComputedStyle(document.querySelector('#sigil-trace')).opacity),
    y: getComputedStyle(document.querySelector('.release')).transform,
  }));
  assert.equal(settled.opacity, '1');
  assert.ok(settled.trace < 0.05, `trace still visible (${settled.trace})`);
  assert.ok(settled.y === 'none' || settled.y === 'matrix(1, 0, 0, 1, 0, 0)', settled.y);
  await moving.close();
  console.log('PASS links: icons, booking copy, VIP card, src tracking, red E, reduced motion, no-JS');
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
