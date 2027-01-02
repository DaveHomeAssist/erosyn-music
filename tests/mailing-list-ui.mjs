// Signup, confirm and unsubscribe pages: labels, fail-closed message, axe, reduced motion.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { chromium } from 'playwright';

const root = process.cwd();
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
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

async function axe(page, selector) {
  await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
  const report = await page.evaluate((root) => axe.run(root ? document.querySelector(root) : document), selector);
  assert.deepEqual(report.violations.map((item) => item.id), [], report.violations.map((item) => `${item.id}: ${item.help}`).join('; '));
}

const browser = await chromium.launch();
try {
  for (const [width, height] of [[375, 812], [1440, 900]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.route('**/api/mail-signup', (route) => route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Mailing list signup is not available yet.', code: 'mail_unconfigured' }),
    }));

    await page.goto(`${origin}/#contact`);
    await page.locator('#home-mail-form').scrollIntoViewIfNeeded();
    await page.getByRole('button', { name: 'Join the list' }).click();
    assert.equal(await page.locator('[data-mail-topic-error]').first().textContent(), 'Pick at least one topic.');
    await page.locator('#home-mail-form input[value="releases"]').check();
    await page.locator('#mail-email').fill('ui@example.test');
    await page.getByRole('button', { name: 'Join the list' }).click();
    await page.waitForFunction(() => document.querySelector('#home-mail-form [data-mail-status]').textContent.includes('not taking signups'));
    assert.match(await page.locator('#home-mail-form [data-mail-status]').innerText(), /Nothing was stored/);
    assert.equal(await page.locator('#home-mail-form [data-mail-fallback]').isVisible(), true);
    await axe(page, '.mail-panel');

    await page.goto(`${origin}/links/`);
    await page.locator('#links-mail-form').scrollIntoViewIfNeeded();
    await page.locator('#links-mail-form input[value="shows"]').check();
    await page.locator('#links-mail-email').fill('links@example.test');
    await page.locator('#links-mail-form button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#links-mail-form [data-mail-status]').textContent.includes('not taking signups'));
    await axe(page, '.mail');

    await page.goto(`${origin}/mail/confirm.html`);
    assert.match(await page.locator('#status').innerText(), /full link|does not subscribe/i);
    await axe(page);

    let posts = [];
    await page.route('**/api/mail-unsubscribe', async (route) => {
      posts.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, status: 'confirmed', email: 'u•••@example.test', topics: ['releases', 'shows'], labels: { releases: 'New releases', shows: 'Shows' } }),
      });
    });
    await page.goto(`${origin}/mail/unsubscribe.html#${'e'.repeat(64)}`);
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Still on'));
    assert.deepEqual(posts, [{ t: 'e'.repeat(64), action: 'status' }]);
    assert.equal(new URL(page.url()).hash, '');
    await axe(page);
    await context.close();
    console.log(`PASS mailing list UI ${width}x${height}: labels, fail-closed, confirm/unsubscribe open with no change, axe, reduced motion`);
  }
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
