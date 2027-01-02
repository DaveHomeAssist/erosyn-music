// In-memory Redis REST double and mocked Resend. Synthetic example.test data only.
// Nothing leaves the process. Keys must stay under erosyn:ml:.
import assert from 'node:assert/strict';

process.env.EROSYN_MAIL_REDIS_URL = 'https://erosyn-mail-redis.invalid';
process.env.EROSYN_MAIL_REDIS_TOKEN = 'mock-only';
process.env.EROSYN_MAIL_HASH_SECRET = 'mock-hash-secret-not-real';
process.env.EROSYN_MAIL_ADMIN_TOKEN = 'test-admin-secret-not-real-0000000000';
process.env.RESEND_API_KEY = 'mock-only';
process.env.EROSYN_MAIL_FROM = 'Erosyn <list@erosynmusic.test>';
process.env.EROSYN_MAIL_PUBLIC_ORIGIN = 'https://erosynmusic.com';

export const mock = { state: new Map(), calls: [], failMail: false, throwMail: false, redisError: false, beforeWrite: null, ackWithoutWrite: false };

export function reset() {
  Object.assign(mock, { state: new Map(), calls: [], failMail: false, throwMail: false, redisError: false, beforeWrite: null, ackWithoutWrite: false });
}

const response = (status, value) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => value,
});

function hashMap(key) {
  if (!mock.state.has(key) || !(mock.state.get(key) instanceof Map)) mock.state.set(key, new Map());
  return mock.state.get(key);
}

export async function mockFetch(url, options = {}) {
  mock.calls.push({ url, method: options.method, payload: options.body ? JSON.parse(options.body) : null, headers: options.headers });
  if (url === 'https://erosyn-mail-redis.invalid') {
    if (mock.redisError) return response(200, { error: 'sensitive backend detail' });
    const payload = JSON.parse(options.body);
    const [command, key, field, value] = payload;
    let result;
    switch (command) {
      case 'SET': {
        const nx = payload.includes('NX');
        if (nx && mock.state.has(key)) result = null;
        else {
          mock.state.set(key, field);
          result = 'OK';
        }
        break;
      }
      case 'GET':
        result = mock.state.has(key) && !(mock.state.get(key) instanceof Map) ? mock.state.get(key) : null;
        break;
      case 'DEL':
        payload.slice(1).forEach((item) => mock.state.delete(item));
        result = 1;
        break;
      case 'HGET':
        result = mock.state.get(key)?.get?.(field) ?? null;
        break;
      case 'HSET':
        if (mock.beforeWrite) await mock.beforeWrite();
        hashMap(key).set(field, value);
        result = 1;
        break;
      case 'EVAL': {
        if (mock.beforeWrite) await mock.beforeWrite();
        const hashKey = payload[3];
        const hashField = payload[4];
        const expected = payload[5];
        const next = payload[6];
        const current = mock.state.get(hashKey)?.get?.(hashField) ?? '';
        if (current === expected) {
          if (!mock.ackWithoutWrite) hashMap(hashKey).set(hashField, next);
          result = 1;
        } else result = 0;
        break;
      }
      case 'HGETALL':
        result = [...(mock.state.get(key) instanceof Map ? mock.state.get(key) : new Map())].flat();
        break;
      default:
        throw new Error(`Unexpected command ${command}`);
    }
    return response(200, { result });
  }
  if (url === 'https://api.resend.com/emails') {
    if (mock.throwMail) throw new Error('mail transport failed');
    return response(mock.failMail ? 503 : 200, { id: 'mock' });
  }
  throw new Error(`Unexpected external request ${url}`);
}

globalThis.fetch = mockFetch;

export function respond() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; this.ended = true; return this; },
    send(value) { this.body = value; this.ended = true; return this; },
    end(value) { if (value !== undefined) this.body = value; this.ended = true; return this; },
  };
}

export async function invoke(handler, value, method = 'POST', ip = 'test-ip', { query, headers, origin = 'https://erosynmusic.com' } = {}) {
  const res = respond();
  await handler({
    method,
    query: query || {},
    headers: {
      'x-real-ip': ip,
      host: 'erosynmusic.com',
      ...(origin ? { origin } : {}),
      ...(headers || {}),
    },
    body: value,
  }, res);
  assert.equal(res.ended, true, 'Every response path must end');
  return res;
}

export const mails = () => mock.calls.filter((call) => call.url === 'https://api.resend.com/emails');

export function tokenFromMail(index = -1) {
  const mail = mails().at(index);
  return mail.payload.text.match(/confirm\.html#([a-f0-9]{64})/)[1];
}

export function storeKeys() {
  return [...mock.state.keys()].map(String);
}
