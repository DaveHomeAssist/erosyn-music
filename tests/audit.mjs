// Static checks for the November 30 site audit: CSP hashes, cache rules,
// analytics snippets, structured data, copy, icons, and the 404 page.
// No browser. The Playwright suites cover behavior.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, access } from 'node:fs/promises';
import { extname, resolve } from 'node:path';

const config = JSON.parse(await readFile('vercel.json', 'utf8'));
const policy = Object.fromEntries(config.headers.find((entry) => entry.source === '/(.*)').headers
  .map(({ key, value }) => [key.toLowerCase(), value]));
const csp = policy['content-security-policy'];
const scriptSrc = csp.split(';').map((part) => part.trim()).find((part) => part.startsWith('script-src '));

const pages = [
  'index.html',
  'drum-machine.html',
  'erosyn/brand.html',
  'sap.html',
  'brand.html',
  'erosyn/index.html',
  'music/index.html',
  'music/scorcher/index.html',
  'music/fairly-odd-vip/index.html',
  'press/index.html',
  '404.html',
  'stage/index.html',
  'mail/confirm.html',
  'mail/unsubscribe.html',
];
const hashes = [];
for (const name of pages) {
  const html = await readFile(name, 'utf8');
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    const attrs = match[1];
    const type = /type\s*=\s*["']([^"']+)/.exec(attrs);
    const kind = type ? type[1] : 'classic';
    if (!['classic', 'text/javascript', 'application/javascript'].includes(kind)) continue;
    if (/\bsrc\s*=/.test(attrs) && !match[2].trim()) continue;
    hashes.push(createHash('sha256').update(match[2]).digest('base64'));
  }
}
assert.ok(hashes.length >= 6, 'expected the inline page scripts');
for (const hash of hashes) {
  assert.ok(scriptSrc.includes(`'sha256-${hash}'`), `CSP is missing the hash for an inline script (sha256-${hash})`);
}
assert.equal(scriptSrc.includes("'unsafe-inline'"), false);

const versioned = /^\/(?:erosyn\/.+-v\d+|fonts\/.+)\.(?:png|jpe?g|webp|avif|svg|pdf|woff2)$/;
const cache = config.headers.find((entry) => entry.headers.some((header) => header.key === 'Cache-Control'));
assert.equal(cache.source, '/:asset((?:erosyn/.+-v\\d+|fonts/.+)\\.(?:png|jpe?g|webp|avif|svg|pdf|woff2))');
assert.equal(cache.headers[0].value, 'public, max-age=31536000, immutable');
for (const path of [
  '/erosyn/05-live-visuals/flyers/erosyn-flyer-template-11x17-v01.png',
  '/erosyn/web/erosyn-wordmark-white-160-v01.avif',
  '/erosyn/web/apple-touch-icon-180-v01.png',
  '/fonts/inter-latin-wght-normal-v5.woff2',
]) assert.match(path, versioned, path);
for (const path of [
  '/erosyn/web/erosyn-wordmark-white-800.png',
  '/erosyn/web/releases/scorcher.jpg',
  '/fonts/fonts.css',
  '/index.html',
  '/favicon.ico',
  '/404.html',
]) assert.doesNotMatch(path, versioned, `${path} must not be cached forever`);

const hostRedirect = config.redirects.find((rule) => rule.has?.some((item) => item.type === 'host' && item.value === 'sap-music.vercel.app'));
assert.ok(hostRedirect, 'sap-music.vercel.app redirects to the canonical host');
assert.equal(hostRedirect.destination, 'https://erosynmusic.com/:path');
assert.equal(hostRedirect.permanent, true);
assert.equal(config.redirects.some((rule) => rule.has?.some((item) => item.value?.includes('*'))), false);

const live = [
  'index.html', 'drum-machine.html', 'erosyn/brand.html',
  'music/index.html', 'music/scorcher/index.html', 'music/fairly-odd-vip/index.html', 'press/index.html', '404.html',
];
for (const name of live) {
  const html = await readFile(name, 'utf8');
  assert.match(html, /src="\/js\/vercel-analytics\.js"/, name);
  assert.match(html, /src="\/_vercel\/insights\/script\.js"/, name);
  assert.match(html, /src="\/_vercel\/speed-insights\/script\.js"/, name);
}

const profiles = [
  'https://soundcloud.com/erosynmusic',
  'https://open.spotify.com/artist/4wR3loMCdXnWA2GJBjaBfP',
  'https://music.apple.com/us/artist/erosyn/6821129153',
  'https://www.instagram.com/erosynmusic/',
  'https://www.threads.com/@erosynmusic',
];
for (const name of ['index.html', 'music/index.html', 'press/index.html']) {
  const html = await readFile(name, 'utf8');
  assert.match(html, /"@type": "MusicGroup"/, name);
  for (const url of profiles) assert.ok(html.includes(url), `${name} sameAs ${url}`);
}
for (const name of ['index.html', 'music/scorcher/index.html']) {
  const html = await readFile(name, 'utf8');
  assert.match(html, /"@type": "MusicRecording"[\s\S]*?"genre": "Dubstep"/, name);
}

const home = await readFile('index.html', 'utf8');
assert.match(home, />11 releases</);
assert.equal(home.includes('11 tracks'), false);
assert.match(home, /Live set · 29 Dec 2025 · 44:43/);
assert.match(home, /Live set · 11 Jul 2025 · 1:00:43/);
assert.match(home, /data-date="29 Dec 2025"/);
assert.match(home, /data-date="11 Jul 2025"/);
assert.match(home, /@font-face[\s\S]*font-family: Inter[\s\S]*font-display: swap/);
assert.equal(home.includes('fonts.googleapis.com'), false);
assert.equal((home.match(/<h1\b/g) || []).length, 1);
assert.equal((home.match(/<h2 class="view__title"/g) || []).length, 6);

const brand = await readFile('erosyn/brand.html', 'utf8');
assert.match(brand, /property="og:title"/);
assert.match(brand, /name="twitter:card"/);
assert.match(brand, /font-family: Inter[\s\S]*font-display: swap/);
const drum = await readFile('drum-machine.html', 'utf8');
assert.match(drum, /property="og:image:width" content="1200"/);
assert.match(drum, /name="twitter:card" content="summary_large_image"/);
assert.equal(drum.includes('unsafe-inline'), false);

const press = await readFile('press/index.html', 'utf8');
assert.match(press, /property="og:image:width" content="1400"/);
assert.match(press, /property="og:image:height" content="788"/);

const missing = await readFile('404.html', 'utf8');
assert.match(missing, /name="robots" content="noindex"/);
assert.match(missing, /href="\/"/);
assert.match(missing, /That page isn't here/);

const touch = await readFile('erosyn/web/apple-touch-icon-180-v01.png');
assert.equal(touch.readUInt32BE(16), 180);
assert.equal(touch.readUInt32BE(20), 180);
assert.ok(touch.length < 30000, 'apple touch icon stays small');
const ico = await readFile('favicon.ico');
assert.ok(ico.length > 100 && ico.length < 20000);

// Ship gate for A Fairly Odd VIP: the card carries SLOT: values until the track is
// live on SoundCloud. Fill them with tools/fill-fairly-odd-vip.py; this stays red until then.
for (const name of ['index.html', 'music/index.html']) {
  const html = await readFile(name, 'utf8');
  assert.equal(html.includes('SLOT:'), false, `${name} still has unfilled A Fairly Odd VIP slots (run tools/fill-fairly-odd-vip.py)`);
}
assert.ok((await readFile('erosyn/web/releases/a-fairly-odd-vip.jpg').catch(() => null)), 'A Fairly Odd VIP cover is missing (run tools/fill-fairly-odd-vip.py)');
// Palette v02 is live. Every palette page carries the same v02 block, only the reds differ from v01,
// text pairs keep AA contrast, and no page hardcodes a red outside the token blocks.
const palettePages = ['index.html', 'drum-machine.html', 'stage/index.html', 'links/index.html', 'stickers/index.html', 'erosyn/brand.html', 'mail/confirm.html', 'mail/unsubscribe.html'];
const brandNames = ['--void-black', '--signal-red', '--bloodline-red', '--bone-white', '--static-gray', '--warning-amber'];
const tokens = (body) => Object.fromEntries([...body.matchAll(/(--[a-z-]+):\s*(#[0-9a-f]{6}|\d+, \d+, \d+);/gi)].map((m) => [m[1], m[2].toLowerCase()]));
const triplet = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ');
const luminance = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
let firstV02;
for (const name of palettePages) {
  const html = await readFile(name, 'utf8');
  assert.match(html, /<html[^>]*data-palette="v02"/, `${name}: palette v02 is on (tools/set-palette.py)`);
  const block = html.match(/:root\[data-palette="v02"\] \{([^}]*)\}/);
  assert.ok(block, `${name} has the v02 block`);
  const v02 = tokens(block[1]);
  const v01 = tokens(html.slice(html.indexOf(':root {'), block.index));
  firstV02 ??= v02;
  assert.deepEqual(v02, firstV02, `${name}: same v02 values as the homepage`);
  for (const token of brandNames) {
    assert.ok(v01[token] && v02[token], `${name} declares ${token} in both palettes`);
    assert.equal(v01[token] !== v02[token], token.endsWith('-red'), `${name}: only the reds change (${token})`);
  }
  for (const red of ['--signal-red', '--bloodline-red']) {
    for (const set of [v01, v02]) assert.equal(set[`${red}-rgb`], triplet(set[red]), `${name}: ${red}-rgb matches its hex`);
  }
  assert.equal((html.match(/ff1b1b|9e0018|rgba\(255, ?27, ?27|rgba\(158, ?0, ?24/gi) || []).length, 2, `${name}: v01 reds appear only in the v01 tokens`);
}
assert.ok(contrast(firstV02['--signal-red'], firstV02['--void-black']) >= 4.5, 'signal red text on void (dark theme, buttons)');
assert.ok(contrast(firstV02['--bloodline-red'], firstV02['--bone-white']) >= 4.5, 'bloodline red text on bone (light theme)');

// Stage loop: unlisted. noindex in the page and the header, no sitemap entry, no inline script, no links from the site.
const stage = await readFile('stage/index.html', 'utf8');
assert.match(stage, /name="robots" content="noindex, nofollow"/);
assert.match(stage, /<script defer src="\/js\/stage-loop\.js"><\/script>/);
for (const file of ['js/vendor/gsap/gsap.min.js', 'js/vendor/gsap/CustomEase.min.js']) {
  assert.ok(stage.includes(`<script defer src="/${file}"></script>`), `stage loop loads ${file}`);
  assert.match(await readFile(file, 'utf8'), /3\.15\.1/);
}
assert.equal((await readFile('sitemap.xml', 'utf8')).includes('/stage/'), false, 'stage loop stays out of the sitemap');
assert.equal((await readFile('sitemap.xml', 'utf8')).includes('/mail/'), false, 'confirm and unsubscribe stay out of the sitemap');
assert.match(await readFile('mail/confirm.html', 'utf8'), /name="robots" content="noindex, nofollow"/);
assert.match(await readFile('mail/unsubscribe.html', 'utf8'), /name="robots" content="noindex, nofollow"/);
for (const name of ['mail/confirm.html', 'mail/unsubscribe.html']) {
  const html = await readFile(name, 'utf8');
  assert.match(html, /name="referrer" content="no-referrer"/, name);
  assert.match(html, /<script src="\/js\/mail-token\.js"><\/script>/, `${name} strips the token before analytics`);
  assert.match(html, /src="\/js\/vercel-analytics\.js"/, name);
  assert.match(html, /src="\/_vercel\/insights\/script\.js"/, name);
  assert.match(html, /src="\/_vercel\/speed-insights\/script\.js"/, name);
  assert.ok(html.indexOf('/js/mail-token.js') < html.indexOf('/js/vercel-analytics.js'), `${name} loads mail-token.js before analytics`);
}
const mailHeader = config.headers.find((entry) => entry.source === '/mail/(.*)');
assert.equal(mailHeader?.headers.find((h) => h.key === 'X-Robots-Tag')?.value, 'noindex, nofollow');
assert.equal(mailHeader?.headers.find((h) => h.key === 'Referrer-Policy')?.value, 'no-referrer');
const stageHeader = config.headers.find((entry) => entry.source === '/stage/(.*)');
assert.equal(stageHeader?.headers.find((h) => h.key === 'X-Robots-Tag')?.value, 'noindex, nofollow');
for (const name of live) assert.equal((await readFile(name, 'utf8')).includes('/stage/'), false, `${name} must not link the stage loop`);

// Sticker contact sheet: twelve designs, web previews, print downloads, and the pack zip.
// The sheet stays as published: listed in the sitemap, no noindex, and not linked from the site.
const stickerDesigns = [
  { file: '01-signal', w: 3200, h: 1600, name: 'Signal', size: '4 × 2 in' },
  { file: '02-red-ticket', w: 3200, h: 1600, name: 'Red Ticket', size: '4 × 2 in' },
  { file: '03-night-poster', w: 2000, h: 2400, name: 'Night Poster', size: '2.5 × 3 in' },
  { file: '04-bone-label', w: 2800, h: 1400, name: 'Bone Label', size: '3.5 × 1.75 in' },
  { file: '05-monogram', w: 1969, h: 2840, name: 'Monogram', size: '2.46 × 3.55 in' },
  { file: '06-wordmark', w: 3160, h: 2108, name: 'Wordmark', size: '3.95 × 2.64 in' },
  { file: '07-black-rose', w: 1820, h: 2700, name: 'Black Rose', size: '2.28 × 3.38 in' },
  { file: '08-scorcher', w: 2580, h: 3087, name: 'Scorcher', size: '3.23 × 3.86 in' },
  { file: '09-early-seal', w: 2400, h: 2400, name: 'Early Seal', size: '3 in circle' },
  { file: '10-transport', w: 3200, h: 1000, name: 'Transport', size: '4 × 1.25 in' },
  { file: '11-caution-heavy-bass', w: 2400, h: 1600, name: 'Heavy Bass', size: '3 × 2 in' },
  { file: '12-waveform-strip', w: 4000, h: 1000, name: 'Waveform', size: '5 × 1.25 in' },
];
const retiredStickers = ['original.png', 'red-ticket.png', 'night-poster.png', 'bone-label.png'];
const sheet = await readFile('stickers/index.html', 'utf8');
assert.equal(sheet.includes('noindex'), false, 'sticker sheet stays indexable, as published');
assert.equal(sheet.includes('MOCKUP'), false, 'the design preview badge is not part of the page');
assert.equal(/page-preview/i.test(sheet), false);
assert.ok((await readFile('sitemap.xml', 'utf8')).includes('https://erosynmusic.com/stickers/'));
for (const name of ['index.html', 'links/index.html', 'music/index.html', 'press/index.html', 'drum-machine.html', 'erosyn/brand.html', 'stage/index.html']) {
  assert.equal((await readFile(name, 'utf8')).includes('/stickers'), false, `${name} must not link the sticker sheet`);
}
const stickerImgs = [...sheet.matchAll(/<img\b[^>]*>/g)].map((match) => match[0]).filter((tag) => tag.includes('web/'));
assert.equal(stickerImgs.length, 12);
assert.ok(stickerImgs.every((tag) => /width="\d+"/.test(tag) && /height="\d+"/.test(tag)), 'every sticker preview sets width and height');
assert.equal(stickerImgs.filter((tag) => tag.includes('loading="lazy"')).length, 9);
assert.ok(stickerImgs[0].includes('fetchpriority="high"'));
assert.equal(stickerImgs.slice(0, 3).some((tag) => tag.includes('loading="lazy"')), false);
assert.equal(/<img\b[^>]*src="[^"]+\.png"/.test(sheet), false, 'the page must not display the print PNGs');
const stickerUrls = ['/stickers/', '/stickers/erosyn-sticker-pack.zip'];
for (const design of stickerDesigns) {
  assert.ok(sheet.includes(`>${design.name}<`), design.name);
  assert.ok(sheet.includes(design.size), `${design.name} print size`);
  const png = await readFile(`stickers/${design.file}.png`);
  assert.equal(png.readUInt32BE(16), design.w, `${design.file} width`);
  assert.equal(png.readUInt32BE(20), design.h, `${design.file} height`);
  const webp = await readFile(`stickers/web/${design.file}.webp`);
  const avif = await readFile(`stickers/web/${design.file}.avif`);
  assert.ok(webp.length > 500 && webp.length < 150000, `${design.file}.webp is ${webp.length} bytes`);
  assert.ok(avif.length > 500 && avif.length < 150000, `${design.file}.avif is ${avif.length} bytes`);
  assert.ok(webp.length < png.length / 2, `${design.file} preview is smaller than the print PNG`);
  for (const ext of ['png', 'svg']) stickerUrls.push(`/stickers/${design.file}.${ext}`);
  for (const ext of ['webp', 'avif']) stickerUrls.push(`/stickers/web/${design.file}.${ext}`);
}
const zip = await readFile('stickers/erosyn-sticker-pack.zip');
assert.equal(zip.subarray(0, 4).toString(), 'PK\u0003\u0004');
const zipNames = zip.toString('latin1');
for (const design of stickerDesigns) {
  assert.ok(zipNames.includes(`${design.file}.png`) && zipNames.includes(`${design.file}.svg`), `${design.file} is in the pack`);
}
for (const name of retiredStickers) {
  const stale = new RegExp(`(?<!\\d-)${name.replace('.', '\\.')}`);
  assert.equal(stale.test(sheet), false, `stale ${name} is still linked`);
  assert.equal(stale.test(zipNames), false, `stale ${name} is in the pack`);
  await assert.rejects(access(`stickers/${name}`), { code: 'ENOENT' }, `stale ${name} is still on disk`);
}
const stickerTypes = { '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif', '.zip': 'application/zip' };
const stickerRoot = process.cwd();
const stickerServer = createServer(async (req, res) => {
  try {
    const path = resolve(stickerRoot, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/\/$/, '/index.html'));
    if (!path.startsWith(stickerRoot + '/')) { res.writeHead(403).end(); return; }
    res.setHeader('Content-Type', stickerTypes[extname(path)] || 'application/octet-stream');
    res.end(await readFile(path));
  } catch { res.writeHead(404).end(); }
});
await new Promise((resolveListen) => stickerServer.listen(0, '127.0.0.1', resolveListen));
try {
  const stickerOrigin = `http://127.0.0.1:${stickerServer.address().port}`;
  for (const path of stickerUrls) {
    const response = await fetch(stickerOrigin + path);
    assert.equal(response.status, 200, path);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.length > 500, `${path} is ${bytes.length} bytes`);
  }
  for (const name of retiredStickers) {
    const response = await fetch(`${stickerOrigin}/stickers/${name}`);
    assert.equal(response.status, 404, `retired /stickers/${name}`);
  }
} finally {
  await new Promise((resolveClose) => stickerServer.close(resolveClose));
}

console.log('PASS audit: hashes, cache, analytics, structured data, copy, icons, 404, palette v02 live on 8 pages, stage loop unlisted, mailing list pages unlisted, release slots filled, 12 stickers and downloads resolve');
