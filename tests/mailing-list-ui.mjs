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

    const token = 'ab'.repeat(32);
    const leaks = [];
    const views = [];
    const vitals = [];
    const capture = (request) => {
      const url = request.url();
      const referer = request.headers().referer || '';
      const body = request.postData() || '';
      const analytics = /\/_vercel\/insights|\/_vercel\/speed-insights|vitals\.vercel/.test(url);
      if (referer.includes(token) || (analytics && `${url} ${body}`.includes(token))) {
        leaks.push(`${url} ${referer} ${body}`);
      }
    };
    page.on('request', capture);
    await page.route('**/_vercel/insights/script.js', (route) => route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: `(() => {
        let beforeSend = null;
        const queued = window.vaq || [];
        window.va = function () { if (arguments[0] === 'beforeSend') beforeSend = arguments[1]; };
        queued.forEach((args) => window.va.apply(null, args));
        window.vaq = [];
        let event = { type: 'pageview', url: location.href };
        if (beforeSend) event = beforeSend(event);
        if (!event) return;
        fetch('/_vercel/insights/view', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ o: event.url, dp: new URL(event.url, location.origin).pathname, r: document.referrer }) });
      })();`,
    }));
    await page.route('**/_vercel/speed-insights/script.js', (route) => route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: `(() => {
        let beforeSend = window.speedInsightsBeforeSend || null;
        const queued = window.siq || [];
        window.si = function () { if (arguments[0] === 'beforeSend') beforeSend = arguments[1]; };
        queued.forEach((args) => window.si.apply(null, args));
        window.siq = [];
        let event = { url: location.href };
        if (beforeSend) event = beforeSend(event);
        if (!event) return;
        fetch('/_vercel/speed-insights/vitals', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: event.url }) });
      })();`,
    }));
    await page.route('**/_vercel/insights/view', async (route) => {
      views.push(JSON.parse(route.request().postData() || '{}'));
      await route.fulfill({ status: 200, body: '{}' });
    });
    await page.route('**/_vercel/speed-insights/vitals', async (route) => {
      vitals.push(JSON.parse(route.request().postData() || '{}'));
      await route.fulfill({ status: 200, body: '{}' });
    });
    const waitForCount = async (list, count) => {
      for (let i = 0; i < 40 && list.length < count; i += 1) await page.waitForTimeout(50);
    };
    await page.goto(`${origin}/`);
    await page.goto(`${origin}/mail/confirm.html#${token}`);
    await page.waitForFunction(() => location.hash === '' && location.search === '');
    assert.equal(await page.locator('#confirm').isEnabled(), true);
    await waitForCount(views, 1);
    await waitForCount(vitals, 1);
    await page.goto(`${origin}/mail/unsubscribe.html?t=${token}`);
    await page.waitForFunction(() => location.hash === '' && location.search === '');
    await waitForCount(views, 2);
    await waitForCount(vitals, 2);
    await page.goto(`${origin}/`);
    await page.waitForTimeout(200);
    page.off('request', capture);
    assert.deepEqual(leaks, [], 'mail tokens must not appear in analytics requests or the Referer header');
    assert.ok(views.some((item) => item.dp === '/mail/confirm.html' && !String(item.o).includes(token)), 'confirm page view still fires with a redacted path');
    assert.ok(views.some((item) => item.dp === '/mail/unsubscribe.html' && !String(item.o).includes(token)), 'unsubscribe page view still fires with a redacted path');
    assert.ok(vitals.some((item) => String(item.url).includes('/mail/confirm.html') && !String(item.url).includes(token)), 'confirm Speed Insights still fires with a redacted URL');
    assert.ok(vitals.some((item) => String(item.url).includes('/mail/unsubscribe.html') && !String(item.url).includes(token)), 'unsubscribe Speed Insights still fires with a redacted URL');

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
