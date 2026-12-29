import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { extname, resolve } from 'node:path';
import { chromium } from 'playwright';

const root = process.cwd();
const mime = { '.html': 'text/html', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.xml': 'application/xml' };
const server = createServer(async (req, res) => {
  const path = resolve(root, '.' + new URL(req.url, 'http://localhost').pathname.replace(/\/$/, '/index.html'));
  if (!path.startsWith(root + '/')) return res.writeHead(403).end();
  try {
    const data = await readFile(path);
    res.setHeader('Content-Type', mime[extname(path)] || 'application/octet-stream');
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = process.env.EROSYN_URL || `http://127.0.0.1:${server.address().port}`;
const site = 'https://erosynmusic.com';
const pages = [
  ['/music/', 'Erosyn music'],
  ['/music/scorcher/', 'Scorcher'],
  ['/press/', 'Erosyn press kit'],
];

// Release pages come from data/releases/*.json through tools/build-release-pages.py.
for (const tool of ['tools/build-search-pages.py', 'tools/build-release-pages.py']) {
  const run = spawnSync('python3', [tool, '--check'], { encoding: 'utf8' });
  assert.equal(run.status, 0, `${tool} --check: ${run.stdout}${run.stderr}`);
}
const gate = spawnSync('python3', ['-c', `
import sys; sys.path.insert(0, 'tools')
from release_data import validate
base = dict(slug='x', status='live', title='X', eyebrow='Single', genre='Dubstep', summary='S.', description='D.',
            coverAlt='X cover', releaseDate='2026-11-05', duration='3:30', cover='erosyn/web/releases/scorcher.jpg', todo=[])
ok = dict(base, links=dict(spotify='https://open.spotify.com/track/6bCqCFf0fjrOiBsiZHSq1j'))
assert validate(ok) == [], validate(ok)
for bad in [dict(base, links=dict(spotify='https://example.com/x')),
            dict(base, links=dict(spotify='https://open.spotify.com/track/SLOT:id')),
            dict(base, links=dict(soundcloud='https://soundcloud.evil.com/x')),
            dict(base, links={}),
            dict(ok, todo=['date']),
            dict(ok, releaseDate='2999-01-01'),
            dict(ok, status='presave', releaseDate='2999-01-01'),
            dict(ok, status='presave', releaseDate='2999-01-01', links=dict(presave='https://example.com/p'))]:
    assert validate(bad), bad
print('ok')
`], { encoding: 'utf8' });
assert.equal(gate.stdout.trim(), 'ok', gate.stderr);
const releases = await Promise.all((await readdir('data/releases')).filter((name) => name.endsWith('.json'))
  .map(async (name) => JSON.parse(await readFile(`data/releases/${name}`, 'utf8'))));
for (const release of releases.filter((r) => r.status === 'presave' || r.status === 'live')) {
  pages.push([`/music/${release.slug}/`, release.title]);
}
const staged = releases.filter((r) => r.status === 'staged').map((r) => `/music/${r.slug}/`);
console.log('PASS release records validate; fake, placeholder and wrong-host links are refused');

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const desktop = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
  const desktopPage = await desktop.newPage();
  const home = await page.goto(origin);
  assert.equal(home.status(), 200);
  for (const [path] of pages.slice(0, 3)) assert.equal(await page.locator(`a[href="${path}"]`).count(), 1);
  assert.ok(await page.locator('a[href="https://soundcloud.com/erosynmusic/a-fairly-odd-vip-free-download"]').count() >= 1);
  const sitemap = await (await context.request.get(origin + '/sitemap.xml')).text();
  const titles = new Set();
  for (const [path, heading] of pages) {
    const response = await page.goto(origin + path);
    assert.equal(response.status(), 200);
    assert.equal(await page.getByRole('heading', { level: 1 }).innerText(), heading);
    assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), site + path);
    assert.equal(await page.locator('meta[property="og:url"]').getAttribute('content'), site + path);
    assert.ok(await page.locator('meta[name="description"]').getAttribute('content'));
    titles.add(await page.title());
    assert.ok(sitemap.includes(`<loc>${site + path}</loc>`));
    const image = await page.locator('meta[property="og:image"]').getAttribute('content');
    assert.ok((await context.request.get(origin + new URL(image).pathname)).ok());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const desktopResponse = await desktopPage.goto(origin + path);
    assert.equal(desktopResponse.status(), 200);
    assert.ok(await desktopPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (path === '/music/') {
      assert.equal(await page.locator('.catalog li').count(), 11);
      assert.equal(await page.locator('a[href="/music/fairly-odd-vip/"]').count(), 1);
      assert.equal(await page.locator('a[href="https://soundcloud.com/erosynmusic/a-fairly-odd-vip-free-download"]').count(), 0);
    }
    if (path === '/music/scorcher/') {
      const recording = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
      assert.equal(recording.url, site + path);
      for (const platform of ['Spotify', 'Apple Music', 'SoundCloud']) {
        assert.ok(await page.getByRole('link', { name: platform, exact: true }).getAttribute('href'));
      }
      const still = page.locator('img.still');
      assert.equal(await still.getAttribute('src'), '/erosyn/web/scorcher-visualizer-1280.jpg');
      assert.ok((await context.request.get(origin + '/erosyn/web/scorcher-visualizer-1280.jpg')).ok());
    }
    if (path === '/press/') {
      const pdf = await page.getByRole('link', { name: 'Press sheet (PDF)' }).getAttribute('href');
      assert.ok((await context.request.get(origin + pdf)).ok());
      assert.equal(await page.locator('img.still').getAttribute('src'), '/erosyn/web/scorcher-visualizer-1280.jpg');
    }
    if (path === '/music/fairly-odd-vip/') {
      assert.equal(await page.getByRole('link', { name: 'Listen on SoundCloud', exact: true }).getAttribute('href'),
        'https://soundcloud.com/erosynmusic/a-fairly-odd-vip-free-download');
      assert.match(await page.locator('main').innerText(), /Bringing the magic back to close out 2026/);
      assert.match(await page.locator('main').innerText(), /December 10, 2026/);
      assert.match(await page.locator('main').innerText(), /3:36/);
      assert.match(await page.locator('.eyebrow').innerText(), /VIP · SoundCloud/);
      assert.doesNotMatch(await page.locator('main').innerText(), /exclusive|free download|instant download|ungated/i);
    }
    console.log(`PASS ${path} loads without JavaScript with self-canonical and sitemap entry`);
  }
  assert.equal(titles.size, pages.length);
  for (const path of staged) {
    assert.equal(sitemap.includes(site + path), false, `${path} is staged but in sitemap.xml`);
    assert.equal((await context.request.get(origin + path)).status(), 404, `${path} is staged but served`);
    await page.goto(origin + '/music/');
    assert.equal(await page.locator(`a[href="${path}"]`).count(), 0);
    console.log(`PASS ${path} is staged: no page, no sitemap entry, no catalog link`);
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
