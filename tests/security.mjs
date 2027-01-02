// Checks the published security policy in vercel.json.
//
// Local (default): serves the repository with the vercel.json headers applied,
// then drives every live page in Chromium (all seven homepage views, the
// SoundCloud player, the booking draft, the brand guide and the rhythm
// machine) and fails on any Content Security Policy violation.
//
// Live: EROSYN_URL=https://erosynmusic.com node tests/security.mjs also checks
// that production sends exactly the vercel.json headers and that the retired
// Notion intake is gone. No request writes anything.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { chromium } from 'playwright';

const config = JSON.parse(await readFile('vercel.json', 'utf8'));
const rule = (config.headers || []).find((entry) => entry.source === '/(.*)');
assert.ok(rule, 'vercel.json needs a header rule for "/(.*)"');
const policy = Object.fromEntries(rule.headers.map(({ key, value }) => [key.toLowerCase(), value]));

const csp = policy['content-security-policy'];
assert.ok(csp, 'Content-Security-Policy is missing');
const directives = Object.fromEntries(csp.split(';').map((part) => part.trim()).filter(Boolean)
  .map((part) => { const [name, ...values] = part.split(/\s+/); return [name, values]; }));
for (const [name, expected] of Object.entries({
  'default-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'frame-ancestors': ["'none'"],
  'frame-src': ['https://w.soundcloud.com'],
})) {
  assert.deepEqual(directives[name], expected, `CSP ${name} should be ${expected.join(' ')}`);
}
assert.ok(!/(^|\s)\*(\s|;|$)|https:(\s|;|$)|fonts\.googleapis|unsafe-eval/.test(csp), 'CSP must not allow wildcards, any https: source, Google Fonts or eval');
assert.ok(!directives['script-src'].includes("'unsafe-inline'"), 'script-src drops unsafe-inline; inline scripts are hashed');
assert.ok(directives['script-src'].some((value) => value.startsWith("'sha256-")), 'script-src allows the hashed inline scripts');
for (const host of ['https://vitals.vercel-insights.com', 'https://vitals.vercel-analytics.com']) {
  assert.ok(directives['connect-src'].includes(host), `connect-src allows ${host}`);
}
assert.match(policy['strict-transport-security'] || '', /^max-age=\d+; includeSubDomains$/);
assert.doesNotMatch(policy['strict-transport-security'] || '', /preload/i);
assert.equal(policy['x-content-type-options'], 'nosniff');
assert.equal(policy['x-frame-options'], 'DENY');
assert.equal(policy['referrer-policy'], 'strict-origin-when-cross-origin');
assert.match(policy['permissions-policy'] || '', /camera=\(\)/);
assert.match(policy['permissions-policy'] || '', /microphone=\(\)/);
assert.match(policy['permissions-policy'] || '', /geolocation=\(\)/);

const root = process.cwd();
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.pdf': 'application/pdf', '.txt': 'text/plain', '.xml': 'application/xml', '.md': 'text/markdown' };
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
const live = process.env.EROSYN_URL;
const origin = live || `http://127.0.0.1:${server.address().port}`;

if (live) {
  for (const path of ['/', '/erosyn/brand.html', '/drum-machine.html', '/robots.txt']) {
    const response = await fetch(origin + path, { redirect: 'manual' });
    assert.equal(response.status, 200, `${path} status`);
    for (const [key, value] of Object.entries(policy)) {
      assert.equal(response.headers.get(key), value, `${path} ${key}`);
    }
  }
  const intake = await fetch(origin + '/api/notion-intake', { redirect: 'manual' });
  assert.equal(intake.status, 404, 'the retired Notion intake should be gone');
  console.log('PASS live headers match vercel.json on four paths; /api/notion-intake returns 404');
}

const browser = await chromium.launch();
try {
  for (const [width, height] of [[375, 812], [1440, 900]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        window.__cspViolations.push(`${event.violatedDirective} blocked ${event.blockedURI || 'inline'} on ${location.pathname}`);
      });
    });
    const page = await context.newPage();
    const errors = [];
    const violations = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (/Content Security Policy/i.test(message.text())) violations.push(message.text()); });
    const collect = async () => violations.push(...await page.evaluate(() => window.__cspViolations.splice(0)));

    const first = await page.goto(`${origin}/`);
    if (!live) assert.equal(first.headers()['content-security-policy'], csp, 'local server applies the policy');
    for (const view of ['home', 'music', 'visuals', 'about', 'shows', 'press', 'contact']) {
      await page.goto(`${origin}/#${view}`);
      await page.waitForTimeout(250);
      await collect();
    }

    await page.goto(`${origin}/#music`);
    await page.locator('#deck-play').click();
    const frame = page.locator('#deck-player iframe');
    await frame.waitFor({ state: 'attached' });
    assert.match(await frame.getAttribute('src'), /^https:\/\/w\.soundcloud\.com\/player\//);
    await page.waitForTimeout(1500);
    await collect();

    await page.goto(`${origin}/#contact`);
    await page.locator('#f-name').fill('Policy Check');
    await page.locator('#f-email').fill('test@example.com');
    await page.locator('#f-reason').selectOption('booking');
    await page.locator('#f-message').fill('Date: 12 December');
    await page.getByRole('button', { name: 'Prepare email', exact: true }).click();
    assert.equal(await page.locator('#email-draft').isVisible(), true);
    await collect();

    await page.goto(`${origin}/erosyn/brand.html`);
    await page.waitForLoadState('networkidle');
    await page.mouse.wheel(0, 20000);
    await page.waitForTimeout(500);
    await collect();

    await page.goto(`${origin}/drum-machine.html`);
    await page.getByRole('textbox', { name: 'Describe a style' }).fill('warehouse halftime');
    await page.getByRole('button', { name: 'Load pattern', exact: true }).click();
    await page.locator('#playBtn').click();
    await page.waitForTimeout(500);
    await page.locator('#playBtn').click();
    await collect();

    // Stage screen loop: runs under the same policy, fits the viewport without page scroll.
    await page.goto(`${origin}/stage/`);
    await page.waitForFunction(() => window.erosynStage);
    const stageAt = (phase, offset) => page.evaluate(([name, ms]) => {
      window.erosynStage.seek(window.erosynStage.PHASES[name].start + ms);
      const seen = (selector) => [...document.querySelectorAll(selector)].filter((el) => getComputedStyle(el).visibility === 'visible' && Number(getComputedStyle(el).opacity) > 0).length;
      const box = document.getElementById('stage').getBoundingClientRect();
      const field = document.querySelector('.field').getBoundingClientRect();
      return { e: seen('#e-core'), eBands: seen('#tear-e .band') > 0, word: seen('#wordmark'), wordBands: seen('#tear-word .band') > 0,
        scroll: document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth,
        inside: box.left >= -1 && box.top >= -1 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1,
        ratio: Math.abs(box.width / box.height - 16 / 9) < .01, covers: field.width === innerWidth && field.height === innerHeight };
    }, [phase, offset]);
    const fits = { scroll: true, inside: true, ratio: true, covers: true };
    assert.deepEqual(await stageAt('glitch', 300), { e: 0, eBands: true, word: 0, wordBands: false, ...fits }, 'the glitch tears the E before Lock');
    assert.deepEqual(await stageAt('idle', 500), { e: 1, eBands: false, word: 0, wordBands: false, ...fits }, 'the E locks whole');
    assert.deepEqual(await stageAt('wordmark', 1000), { e: 0, eBands: false, word: 1, wordBands: false, ...fits }, 'the wordmark holds whole');
    // Clean loop: the last frame and the first frame are the same picture.
    // A still cursor over the moving loop never brings up the key hints; a real mouse move does.
    const hints = () => page.evaluate(() => document.body.classList.contains('pointer'));
    await page.waitForTimeout(300);
    await page.waitForFunction(() => !document.body.classList.contains('pointer') && getComputedStyle(document.querySelector('.hint')).opacity === '0');
    await page.mouse.move(100, 100);
    await page.waitForFunction(() => !document.body.classList.contains('pointer') && getComputedStyle(document.querySelector('.hint')).opacity === '0');
    await page.evaluate(() => { for (let i = 0; i < 3; i += 1) dispatchEvent(new PointerEvent('pointermove', { screenX: 100, screenY: 100 })); });
    await page.waitForFunction(() => !document.body.classList.contains('pointer') && getComputedStyle(document.querySelector('.hint')).opacity === '0');
    await page.evaluate(() => dispatchEvent(new PointerEvent('pointermove', { screenX: 100, screenY: 100 })));
    assert.equal(await hints(), false, 'no hints from a still cursor');
    await page.mouse.move(200, 200);
    assert.equal(await hints(), true, 'hints show when the mouse moves');
    await page.waitForFunction(() => !document.body.classList.contains('pointer') && getComputedStyle(document.querySelector('.hint')).opacity === '0');
    await stageAt('empty', 470);
    const lastFrame = await page.screenshot();
    await page.evaluate(() => window.erosynStage.seek(0));
    const firstFrame = await page.screenshot();
    const compare = await context.newPage();
    const seam = await compare.evaluate(async (frames) => {
      const [a, b] = await Promise.all(frames.map(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
        const draw = canvas.getContext('2d');
        draw.drawImage(image, 0, 0);
        return draw.getImageData(0, 0, image.width, image.height).data;
      }));
      return a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i])), 0);
    }, [lastFrame.toString('base64'), firstFrame.toString('base64')]);
    await compare.close();
    assert.ok(seam <= 1, `the stage loop ends on the frame it starts on (largest channel difference ${seam} of 255; 1 is renderer rounding)`);
    await page.keyboard.press('t');
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
    await collect();

    await page.goto(`${origin}/links/?src=sticker`);
    await page.waitForFunction(() => document.querySelector('#sigil-fill'));
    await page.getByRole('link', { name: 'Play Scorcher on Spotify' }).focus();
    await collect();

    await page.goto(`${origin}/mail/confirm.html`);
    await page.locator('#confirm').waitFor();
    await collect();
    await page.goto(`${origin}/mail/unsubscribe.html`);
    await page.locator('#all').waitFor();
    await collect();

    await page.goto(`${origin}/stickers/`);
    await page.locator('.sheet img').first().waitFor();
    await page.locator('.filters label').filter({ hasText: /^\s*QR\s*$/ }).click();
    await collect();

    assert.deepEqual(violations, [], 'no CSP violations');
    assert.deepEqual(errors, [], 'no page errors');
    console.log(`PASS security policy ${width}x${height}${live ? ' (live)' : ''}: seven views, SoundCloud player, booking draft, brand guide, rhythm machine, stage loop, links page, mailing list pages and sticker sheet run with zero CSP violations`);
    await context.close();
  }
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
