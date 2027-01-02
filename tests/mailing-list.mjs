// Erosyn mailing list API. Synthetic example.test data, mocked Redis and mail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { mock, reset, invoke, mails, tokenFromMail, storeKeys } from './lib/mock-mail.mjs';

const require = createRequire(import.meta.url);
const signup = require('../api/mail-signup.js');
const confirm = require('../api/mail-confirm.js');
const unsubscribe = require('../api/mail-unsubscribe.js');
const subscribers = require('../api/mail-subscribers.js');
const ml = require('../api/_lib/mailing-list.js');

const ADMIN = { authorization: `Bearer ${process.env.EROSYN_MAIL_ADMIN_TOKEN}` };
const form = (email, extra = {}) => ({
  email,
  topics: ['releases', 'shows'],
  consentVersion: ml.CURRENT_CONSENT,
  page: '/',
  formId: 'home-mail-form',
  utm: { source: 'ig', medium: 'story', campaign: 'scorcher' },
  ...extra,
});

function rec(addr) {
  return JSON.parse(mock.state.get(ml.SUBS).get(ml.emailKey(addr)));
}

async function join(email, extra, ip = 'ip-a') {
  const started = await invoke(signup, form(email, extra), 'POST', ip);
  assert.equal(started.statusCode, 200);
  return invoke(confirm, { token: tokenFromMail() }, 'POST', ip);
}

test('forms show the stored consent text and topic labels', () => {
  for (const file of ['index.html', 'links/index.html']) {
    const html = readFileSync(file, 'utf8');
    assert.match(html, /data-consent="erosyn-ml-2027-01-02"/);
    assert.ok(html.includes(ml.CONSENT[ml.CURRENT_CONSENT]), `${file} consent text`);
    assert.ok(html.includes('value="releases"') && html.includes('New releases'));
    assert.ok(html.includes('value="shows"') && html.includes('Shows'));
    assert.equal(/<input[^>]*name="topic"[^>]*checked/.test(html), false);
  }
});

test('signup stores provenance on the pending request only, with a hashed IP', async () => {
  reset();
  assert.equal((await invoke(signup, form('a@example.test', { topics: [] }))).statusCode, 400);
  assert.equal((await invoke(signup, form('a@example.test', { topics: ['sms'] }))).statusCode, 400);
  assert.equal((await invoke(signup, form('a@example.test', { consentVersion: 'made-up' }))).statusCode, 400);
  const ok = await invoke(signup, form('  A@Example.TEST '));
  assert.equal(ok.statusCode, 200);
  assert.equal(mock.state.has(ml.SUBS), false, 'nothing is subscribed before Confirm');
  assert.equal(mails().length, 1);
  assert.deepEqual(mails()[0].payload.to, ['a@example.test']);
  const pending = JSON.parse([...mock.state].find(([key]) => String(key).startsWith('erosyn:ml:confirm:'))[1]);
  assert.equal(pending.email, 'a@example.test');
  assert.equal(pending.ipHash, ml.hashIp('test-ip'));
  assert.notEqual(pending.ipHash, 'test-ip');
  assert.deepEqual(pending.source, {
    page: '/',
    formId: 'home-mail-form',
    utm: { source: 'ig', medium: 'story', campaign: 'scorcher' },
  });
  assert.equal(pending.consentTextSha256, ml.consentHash(ml.CURRENT_CONSENT));
  assert.ok(storeKeys().every((key) => key.startsWith('erosyn:ml:')));
  assert.ok(!storeKeys().some((key) => key.includes('test-ip') || key.includes('@') || key.startsWith('nn:')));
  assert.ok(!storeKeys().some((key) => key.includes(':rl:') || key.includes(':cool:')));
});

test('confirm writes one record with consent provenance', async () => {
  reset();
  const result = await join('b@example.test', { page: '/links/', formId: 'links-mail-form' });
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body.topics, ['releases', 'shows']);
  const record = rec('b@example.test');
  assert.equal(record.status, 'confirmed');
  assert.equal(record.email, 'b@example.test');
  const history = record.history[0];
  assert.equal(history.action, 'confirm');
  assert.equal(history.consentVersion, ml.CURRENT_CONSENT);
  assert.equal(history.source.page, '/links/');
  assert.equal(history.ipHash, ml.hashIp('ip-a'));
  assert.ok(mock.state.has(ml.unsubKey(record.unsubToken)));
});

test('normalized addresses dedupe and merge topics with history', async () => {
  reset();
  await join('  Dup@Example.TEST', { topics: ['releases'] });
  const first = rec('dup@example.test');
  await join('dup@example.test', { topics: ['shows'] }, 'ip-b');
  const record = rec('dup@example.test');
  assert.equal(mock.state.get(ml.SUBS).size, 1);
  assert.deepEqual(record.topics, ['releases', 'shows']);
  assert.equal(record.history.length, 2);
  assert.equal(record.unsubToken, first.unsubToken);
  assert.equal(record.createdAt, first.createdAt);
});

test('unsubscribe per topic, all, GET no-op, and RFC 8058 one-click', async () => {
  reset();
  await join('u@example.test');
  const token = rec('u@example.test').unsubToken;
  const get = await invoke(unsubscribe, undefined, 'GET', 'ip', { query: { t: token }, origin: '' });
  assert.equal(get.statusCode, 303);
  assert.match(get.headers.location, /\/mail\/unsubscribe\.html#[a-f0-9]{64}$/);
  assert.equal(rec('u@example.test').status, 'confirmed');
  const status = await invoke(unsubscribe, { t: token, action: 'status' });
  assert.deepEqual(status.body.topics, ['releases', 'shows']);
  const one = await invoke(unsubscribe, { t: token, action: 'unsubscribe', topic: 'shows' });
  assert.deepEqual(one.body.topics, ['releases']);
  assert.deepEqual(rec('u@example.test').suppressed.topics, ['shows']);
  const all = await invoke(unsubscribe, 'List-Unsubscribe=One-Click', 'POST', 'mail-provider', { query: { t: token }, origin: '' });
  assert.equal(all.statusCode, 200);
  assert.equal(all.body.status, 'unsubscribed');
  const record = rec('u@example.test');
  assert.equal(record.suppressed.all, true);
  assert.equal(record.history.at(-1).via, 'one-click');
  assert.equal(mock.state.get(ml.SUBS).size, 1, 'suppression record is kept');
});

test('stale confirm links requested before unsubscribe are refused', async () => {
  reset();
  await join('s@example.test', { topics: ['releases'] });
  await invoke(signup, form('s@example.test', { topics: ['releases', 'shows'] }), 'POST', 'ip-c');
  const stale = tokenFromMail();
  await new Promise((resolve) => setTimeout(resolve, 5));
  await invoke(unsubscribe, { t: rec('s@example.test').unsubToken, action: 'unsubscribe', topic: 'all' });
  const refused = await invoke(confirm, { token: stale }, 'POST', 'ip-d');
  assert.equal(refused.statusCode, 409);
  assert.equal(refused.body.suppressed, true);
  assert.equal(rec('s@example.test').status, 'unsubscribed');
  assert.equal((await invoke(confirm, { token: stale }, 'POST', 'ip-e')).statusCode, 410);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const back = await join('s@example.test', { topics: ['shows'] }, 'ip-f');
  assert.equal(back.statusCode, 200);
  assert.deepEqual(ml.sendableTopics(rec('s@example.test')), ['shows']);
});

test('staff export requires the admin token and is never a static file', async () => {
  reset();
  await join('x@example.test');
  assert.equal((await invoke(subscribers, undefined, 'GET', 'ip-1')).statusCode, 401);
  assert.equal((await invoke(subscribers, undefined, 'GET', 'ip-2', { headers: { authorization: 'Bearer wrong' } })).statusCode, 401);
  assert.equal((await invoke(subscribers, undefined, 'GET', 'ip-2', { headers: { authorization: 'Bearer wrong' } })).statusCode, 401);
  const json = await invoke(subscribers, undefined, 'GET', 'staff', { headers: ADMIN });
  assert.equal(json.statusCode, 200);
  assert.equal(json.headers['cache-control'], 'no-store');
  assert.equal(json.body.subscribers[0].email, 'x@example.test');
  assert.ok(json.body.subscribers[0].ipHash);
  const csv = await invoke(subscribers, undefined, 'GET', 'staff', { headers: ADMIN, query: { format: 'csv' } });
  assert.equal(csv.statusCode, 200);
  assert.match(String(csv.body).split('\n')[0], /^email,status,sendable/);
  assert.equal(existsSync('subscribers.csv'), false);
  assert.equal(readdirSync('.').some((name) => /subscriber.*\.(csv|json)$/i.test(name)), false);
});

test('missing mail or store config fails closed and stores nothing', async () => {
  reset();
  const mail = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    const res = await invoke(signup, form('nokey@example.test'));
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, 'mail_unconfigured');
    assert.equal(mock.state.size, 0);
    assert.equal(mails().length, 0);
  } finally {
    process.env.RESEND_API_KEY = mail;
  }

  reset();
  const url = process.env.EROSYN_MAIL_REDIS_URL;
  delete process.env.EROSYN_MAIL_REDIS_URL;
  try {
    const res = await invoke(signup, form('nostore@example.test'));
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, 'store_unconfigured');
    assert.equal(mock.state.size, 0);
    assert.equal(mails().length, 0);
  } finally {
    process.env.EROSYN_MAIL_REDIS_URL = url;
  }
});

test('repeat signup from the same IP or address is not rate-limited', async () => {
  reset();
  assert.equal((await invoke(signup, form('again@example.test'), 'POST', 'same-ip')).statusCode, 200);
  assert.equal((await invoke(signup, form('again@example.test'), 'POST', 'same-ip')).statusCode, 200);
  assert.equal(mails().length, 2);
  assert.ok(!storeKeys().some((key) => key.includes(':rl:') || key.includes(':cool:')));
});

test('consent history keeps every event past 50, in order', async () => {
  reset();
  const addr = 'history@example.test';
  for (let i = 0; i < 120; i += 1) {
    const started = await invoke(signup, form(addr, { topics: i % 2 ? ['shows'] : ['releases'] }), 'POST', `ip-${i}`);
    assert.equal(started.statusCode, 200);
    const confirmed = await invoke(confirm, { token: tokenFromMail() }, 'POST', `ip-${i}`);
    assert.equal(confirmed.statusCode, 200);
  }
  const record = rec(addr);
  assert.equal(record.history.length, 120);
  assert.deepEqual(record.history.map((entry) => entry.action), Array(120).fill('confirm'));
  assert.equal(record.history[0].topics[0], 'releases');
  assert.equal(record.history[119].topics[0], 'shows');
});

test('a filled honeypot does not drop a signup unless the switch is on', async () => {
  reset();
  delete process.env.EROSYN_MAIL_HONEYPOT;
  const open = await invoke(signup, form('autofill@example.test', { website: 'http://autofill.test' }));
  assert.equal(open.statusCode, 200);
  assert.equal(mails().length, 1);
  process.env.EROSYN_MAIL_HONEYPOT = '1';
  try {
    const blocked = await invoke(signup, form('bot@example.test', { website: 'http://spam.test' }));
    assert.equal(blocked.statusCode, 200);
    assert.equal(mails().length, 1);
  } finally {
    delete process.env.EROSYN_MAIL_HONEYPOT;
  }
});

test('confirm stays usable after a second click, and pending links do not expire by default', async () => {
  reset();
  await invoke(signup, form('twice@example.test'));
  const pendingKey = [...mock.state.keys()].find((key) => String(key).startsWith('erosyn:ml:confirm:') && !String(key).includes('confirm-used'));
  assert.ok(pendingKey);
  const token = tokenFromMail();
  const first = await invoke(confirm, { token });
  assert.equal(first.statusCode, 200);
  const second = await invoke(confirm, { token });
  assert.equal(second.statusCode, 200);
  assert.equal(second.body.confirmed, true);
});

test('a late confirm cannot reverse a completed unsubscribe', async () => {
  reset();
  await join('race@example.test', { topics: ['releases', 'shows'] });
  await invoke(signup, form('race@example.test', { topics: ['releases', 'shows'] }), 'POST', 'ip-race');
  const stale = tokenFromMail();
  await new Promise((resolve) => setTimeout(resolve, 5));
  mock.beforeWrite = async () => {
    mock.beforeWrite = null;
    const gone = await invoke(unsubscribe, { t: rec('race@example.test').unsubToken, action: 'unsubscribe', topic: 'all' });
    assert.equal(gone.statusCode, 200);
  };
  const late = await invoke(confirm, { token: stale }, 'POST', 'ip-late');
  assert.equal(late.statusCode, 409);
  assert.equal(late.body.suppressed, true);
  const record = rec('race@example.test');
  assert.equal(record.status, 'unsubscribed');
  assert.deepEqual(record.topics, []);
  assert.equal(record.history.some((entry) => entry.action === 'confirm'), true);
  assert.equal(record.history.at(-1).action, 'unsubscribe');
});

test('a rejected or thrown confirmation send stores nothing and can be retried at once', async () => {
  reset();
  mock.failMail = true;
  const rejected = await invoke(signup, form('reject@example.test'));
  assert.equal(rejected.statusCode, 503);
  assert.equal(rejected.body.code, 'mail_failed');
  assert.equal(mock.state.has(ml.SUBS), false);
  assert.equal([...mock.state.keys()].some((key) => String(key).startsWith('erosyn:ml:confirm:')), false);
  mock.failMail = false;
  const retryRejected = await invoke(signup, form('reject@example.test'));
  assert.equal(retryRejected.statusCode, 200);
  assert.equal(mails().length, 2);

  reset();
  mock.throwMail = true;
  const thrown = await invoke(signup, form('throw@example.test'));
  assert.equal(thrown.statusCode, 503);
  assert.equal(thrown.body.code, 'mail_failed');
  assert.equal(mock.state.has(ml.SUBS), false);
  assert.equal([...mock.state.keys()].some((key) => String(key).startsWith('erosyn:ml:confirm:')), false);
  mock.throwMail = false;
  const retryThrown = await invoke(signup, form('throw@example.test'));
  assert.equal(retryThrown.statusCode, 200);
  assert.equal(mails().filter((call) => call.payload.to[0] === 'throw@example.test').length, 2);
});

test('RFC 8058 one-click succeeds only after a durable unsubscribe, and never redirects', async () => {
  reset();
  await join('rfc@example.test');
  const token = rec('rfc@example.test').unsubToken;

  const unknown = await invoke(unsubscribe, 'List-Unsubscribe=One-Click', 'POST', 'mail-provider', { query: { t: 'a'.repeat(64) }, origin: '' });
  assert.equal(unknown.statusCode, 404);
  assert.equal(unknown.headers.location, undefined);
  assert.equal(rec('rfc@example.test').status, 'confirmed');

  const invalid = await invoke(unsubscribe, 'List-Unsubscribe=One-Click', 'POST', 'mail-provider', { query: { t: 'nope' }, origin: '' });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.headers.location, undefined);

  const missing = await invoke(unsubscribe, undefined, 'POST', 'mail-provider', { query: { t: token }, origin: '' });
  assert.equal(missing.statusCode, 400);
  assert.equal(missing.body.ok, undefined);
  assert.equal(rec('rfc@example.test').status, 'confirmed');

  mock.redisError = true;
  const storeFail = await invoke(unsubscribe, 'List-Unsubscribe=One-Click', 'POST', 'mail-provider', { query: { t: token }, origin: '' });
  assert.equal(storeFail.statusCode, 503);
  assert.equal(storeFail.body.ok, undefined);
  assert.equal(storeFail.headers.location, undefined);
  mock.redisError = false;
  assert.equal(rec('rfc@example.test').status, 'confirmed');

  mock.ackWithoutWrite = true;
  const fakeAck = await invoke(unsubscribe, { 'List-Unsubscribe': 'One-Click' }, 'POST', 'mail-provider', { query: { t: token }, origin: '' });
  assert.equal(fakeAck.statusCode, 503);
  assert.equal(fakeAck.body.status, undefined);
  mock.ackWithoutWrite = false;
  assert.equal(rec('rfc@example.test').status, 'confirmed');

  const done = await invoke(unsubscribe, Buffer.from('List-Unsubscribe=One-Click'), 'POST', 'mail-provider', { query: { t: token }, origin: '' });
  assert.equal(done.statusCode, 200);
  assert.equal(done.headers.location, undefined);
  assert.equal(done.body.status, 'unsubscribed');
  assert.equal(rec('rfc@example.test').status, 'unsubscribed');
  assert.equal(rec('rfc@example.test').suppressed.all, true);
});

test('a used confirmation link reports the current subscription, never a false confirm', async () => {
  reset();
  await invoke(signup, form('used@example.test'));
  const token = tokenFromMail();
  assert.equal((await invoke(confirm, { token })).statusCode, 200);
  const again = await invoke(confirm, { token });
  assert.equal(again.statusCode, 200);
  assert.equal(again.body.confirmed, true);
  await invoke(unsubscribe, { t: rec('used@example.test').unsubToken, action: 'unsubscribe', topic: 'all' });
  const replay = await invoke(confirm, { token });
  assert.equal(replay.statusCode, 409);
  assert.equal(replay.body.confirmed, false);
  assert.match(replay.body.error, /already used/);
  assert.match(replay.body.error, /not subscribed/);
  assert.equal(replay.body.topics, undefined);
  assert.equal(rec('used@example.test').status, 'unsubscribed');
});

function multipartOneClick(boundary = '----=_Part_Gmail_123') {
  return [
    `--${boundary}`,
    'Content-Disposition: form-data; name="List-Unsubscribe"',
    '',
    'One-Click',
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

test('RFC 8058 multipart one-click unsubscribes only after a fresh store read', async () => {
  reset();
  await join('multi@example.test');
  const token = rec('multi@example.test').unsubToken;
  const body = multipartOneClick();
  const done = await invoke(unsubscribe, body, 'POST', 'gmail', {
    query: { t: token },
    origin: '',
    headers: { 'content-type': 'multipart/form-data; boundary=----=_Part_Gmail_123' },
  });
  assert.equal(done.statusCode, 200);
  assert.equal(done.body.status, 'unsubscribed');
  const saved = JSON.parse(mock.state.get(ml.SUBS).get(ml.emailKey('multi@example.test')));
  assert.equal(saved.status, 'unsubscribed');
  assert.equal(saved.suppressed.all, true);
  assert.equal(saved.history.at(-1).via, 'one-click');
});

test('stopping Shows does not cancel a pending New releases confirmation', async () => {
  reset();
  await join('topics@example.test', { topics: ['releases', 'shows'] });
  await invoke(signup, form('topics@example.test', { topics: ['releases'] }), 'POST', 'ip-pending');
  const pending = tokenFromMail();
  await new Promise((resolve) => setTimeout(resolve, 5));
  const stopped = await invoke(unsubscribe, { t: rec('topics@example.test').unsubToken, action: 'unsubscribe', topic: 'shows' });
  assert.equal(stopped.statusCode, 200);
  assert.deepEqual(rec('topics@example.test').topics, ['releases']);
  const confirmed = await invoke(confirm, { token: pending }, 'POST', 'ip-confirm');
  assert.equal(confirmed.statusCode, 200);
  assert.equal(confirmed.body.confirmed, true);
  assert.deepEqual(ml.sendableTopics(rec('topics@example.test')), ['releases']);
  assert.equal(rec('topics@example.test').history.some((entry) => entry.action === 'unsubscribe'), true);
});

test('malformed addresses are refused and plus-addresses still sign up', async () => {
  reset();
  for (const email of ['user@domain..com', 'a..b@c.com', 'a@b.com.', 'user@-x.com', 'foo@bar', 'not-an-email']) {
    assert.equal((await invoke(signup, form(email))).statusCode, 400, email);
  }
  assert.equal(mails().length, 0);
  assert.equal((await invoke(signup, form('a+list@example.test'))).statusCode, 200);
  assert.equal(mails().length, 1);
});

test('a re-signup while confirmation is pending issues a fresh link', async () => {
  reset();
  assert.equal((await invoke(signup, form('pending@example.test', { topics: ['releases'] }))).statusCode, 200);
  const first = tokenFromMail();
  assert.equal((await invoke(signup, form('pending@example.test', { topics: ['shows'] }))).statusCode, 200);
  const second = tokenFromMail();
  assert.notEqual(first, second);
  assert.equal(mails().length, 2);
  const pendingKeys = [...mock.state.keys()].filter((key) => String(key).startsWith('erosyn:ml:confirm:') && !String(key).includes('confirm-used'));
  assert.equal(pendingKeys.length, 2);
  assert.equal((await invoke(confirm, { token: first })).statusCode, 200);
  assert.deepEqual(rec('pending@example.test').topics, ['releases']);
  assert.equal((await invoke(confirm, { token: second })).statusCode, 200);
  assert.deepEqual(rec('pending@example.test').topics, ['releases', 'shows']);
  assert.equal(rec('pending@example.test').history.length, 2);
});

test('signup refuses a foreign origin and still accepts a missing Origin', async () => {
  reset();
  assert.equal((await invoke(signup, form('z@example.test'), 'POST', 'ip', { origin: 'https://example.org' })).statusCode, 403);
  assert.equal((await invoke(signup, form('no-origin@example.test'), 'POST', 'ip', { origin: '' })).statusCode, 200);
  assert.equal((await invoke(signup, form('www@example.test'), 'POST', 'ip', { origin: 'https://www.erosynmusic.com' })).statusCode, 200);
});
