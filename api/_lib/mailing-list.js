'use strict';

// Erosyn mailing list: one record per normalized address. Storage keys use the
// erosyn:ml: prefix only. Nothing here reads or writes another project's list.
const { createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto');

const PREFIX = 'erosyn:ml:';
const SUBS = `${PREFIX}subs`;
const CONFIRM_TTL_SEC = 86400;
const EMAIL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

const TOPICS = {
  releases: 'New releases',
  shows: 'Shows',
};
const TOPIC_IDS = Object.keys(TOPICS);

const CONSENT = {
  'erosyn-ml-2027-01-02':
    'Connor will email me about the topics I picked: new releases and shows. I confirm with the link Erosyn sends. Every email has an unsubscribe link. Erosyn does not sell this address.',
};
const CURRENT_CONSENT = 'erosyn-ml-2027-01-02';

const ALLOWED_HOSTS = (process.env.SAP_ALLOWED_HOSTS
  ? process.env.SAP_ALLOWED_HOSTS.split(',').map((entry) => entry.trim()).filter(Boolean)
  : [
      'davehomeassist.github.io',
      'erosynmusic.com',
      'www.erosynmusic.com',
      'standardacidprocedure.com',
      'www.standardacidprocedure.com',
      'localhost',
      '127.0.0.1',
    ]);

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function hmac(secret, value) {
  return createHmac('sha256', secret).update(String(value)).digest('hex');
}

function clip(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function tag(value) {
  return clip(value, 80).replace(/[^\w.\-:/]/g, '').slice(0, 80);
}

function normalizeEmail(value) {
  return clip(value, 200).toLowerCase();
}

function emailKey(email) {
  return sha256(normalizeEmail(email));
}

function consentHash(version) {
  return sha256(CONSENT[version] || '');
}

function newSecret() {
  return randomBytes(32).toString('hex');
}

function validSecret(token) {
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
}

function confirmKey(token) {
  return `${PREFIX}confirm:${sha256(token)}`;
}

function unsubKey(token) {
  return `${PREFIX}unsub:${sha256(token)}`;
}

function parseTopics(value) {
  if (!Array.isArray(value)) return null;
  const ids = [...new Set(value.map((item) => String(item)))];
  if (!ids.length || ids.some((id) => !TOPIC_IDS.includes(id))) return null;
  return TOPIC_IDS.filter((id) => ids.includes(id));
}

function union(a, b) {
  return TOPIC_IDS.filter((id) => (a || []).includes(id) || (b || []).includes(id));
}

function minus(a, b) {
  return (a || []).filter((id) => !(b || []).includes(id));
}

function pushHistory(record, entry) {
  record.history = [...(record.history || []), entry];
  return record;
}

function sendableTopics(record) {
  if (!record || record.status !== 'confirmed' || record.suppressed?.all) return [];
  return minus(record.topics, record.suppressed?.topics);
}

function provenance(body) {
  const utm = body && typeof body.utm === 'object' && body.utm ? body.utm : {};
  const path = clip(body.page, 120);
  return {
    page: /^\/[\w\-./#]*$/.test(path) ? path : '/',
    formId: tag(body.formId || 'mail-form'),
    utm: {
      source: tag(utm.source),
      medium: tag(utm.medium),
      campaign: tag(utm.campaign),
    },
  };
}

function hostFromOrigin(origin) {
  return String(origin || '').replace(/^https?:\/\//, '').split(':')[0];
}

function requestHost(req) {
  return String(req.headers.host || '').split(':')[0];
}

function originAllowed(req) {
  const origin = req.headers.origin || '';
  // A missing Origin is not treated as a block. Browsers send Origin on POST;
  // a present foreign Origin is still refused.
  if (!origin) return true;
  const host = hostFromOrigin(origin);
  if (!host) return false;
  if (ALLOWED_HOSTS.includes(host)) return true;
  return host === requestHost(req);
}

function confirmTtlSec() {
  const raw = process.env.EROSYN_MAIL_CONFIRM_TTL_SEC;
  if (raw == null || raw === '') return 0;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function confirmLockEnabled() {
  return process.env.EROSYN_MAIL_CONFIRM_LOCK === '1';
}

function honeypotEnabled() {
  return process.env.EROSYN_MAIL_HONEYPOT === '1';
}

function usedConfirmKey(token) {
  return `${PREFIX}confirm-used:${sha256(token)}`;
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) return String(forwarded).split(',')[0].trim();
  return req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
}

function hashIp(ip) {
  const secret = process.env.EROSYN_MAIL_HASH_SECRET;
  if (!secret) return '';
  return hmac(secret, ip);
}

function storeConfig() {
  const url = process.env.EROSYN_MAIL_REDIS_URL || '';
  const token = process.env.EROSYN_MAIL_REDIS_TOKEN || '';
  return url && token ? { url, token } : null;
}

function mailConfig() {
  const key = process.env.RESEND_API_KEY || '';
  const from = process.env.EROSYN_MAIL_FROM || '';
  return key && from ? { key, from } : null;
}

function hashSecretReady() {
  return Boolean(process.env.EROSYN_MAIL_HASH_SECRET);
}

function publicOrigin(req) {
  if (process.env.EROSYN_MAIL_PUBLIC_ORIGIN) return process.env.EROSYN_MAIL_PUBLIC_ORIGIN.replace(/\/$/, '');
  const host = requestHost(req);
  if (host && host !== 'localhost' && host !== '127.0.0.1') return `https://${host}`;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return 'https://erosynmusic.com';
}

function contentType(req) {
  return String(req?.headers?.['content-type'] || req?.headers?.['Content-Type'] || '');
}

function parseMultipart(text, type) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(type || '');
  const boundary = match ? String(match[1] || match[2] || '').trim() : '';
  if (!boundary || typeof text !== 'string') return null;
  const fields = {};
  for (const part of text.split(`--${boundary}`)) {
    const name = /(?:^|\r?\n)content-disposition:[^\r\n]*\bname="([^"]+)"/i.exec(part);
    if (!name) continue;
    const split = part.split(/\r?\n\r?\n/);
    if (split.length < 2) continue;
    fields[name[1]] = split.slice(1).join('\n\n').replace(/\r?\n$/, '').replace(/--$/, '').trim();
  }
  return fields;
}

function parseBody(req) {
  let body = req.body;
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  const type = contentType(req);
  if (typeof body === 'string' && /multipart\/form-data/i.test(type)) {
    return parseMultipart(body, type) || {};
  }
  if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  if (typeof body === 'string' && body.trim()) {
    if (/multipart\/form-data/i.test(type) || /^--/.test(body.trim())) {
      return parseMultipart(body, type) || {};
    }
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      return Object.fromEntries(new URLSearchParams(body));
    }
  }
  return {};
}

function isOneClick(req, body) {
  if (body && body['List-Unsubscribe'] === 'One-Click') return true;
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : req.body;
  if (typeof raw !== 'string') return false;
  if (/(?:^|&)List-Unsubscribe=One-Click(?:&|$)/.test(raw)) return true;
  return /name="List-Unsubscribe"[\s\S]*?\r?\n\r?\nOne-Click(?:\r?\n|$)/.test(raw);
}

async function readRawBody(req) {
  if (req.body != null && req.body !== '') return req.body;
  if (typeof req[Symbol.asyncIterator] !== 'function' && typeof req.on !== 'function') return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) {
    timingSafeEqual(left, Buffer.alloc(left.length));
    return false;
  }
  return timingSafeEqual(left, right);
}

function csvEscape(value) {
  let text = String(value == null ? '' : value);
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function csv(rows, columns) {
  const lines = [columns.join(',')];
  for (const row of rows) lines.push(columns.map((column) => csvEscape(row[column])).join(','));
  return `${lines.join('\n')}\n`;
}

function hintEmail(email) {
  const [user, domain] = String(email).split('@');
  return `${(user || '').slice(0, 1)}•••@${domain || ''}`;
}

function applyCors(req, res, methods) {
  const origin = req.headers.origin || '';
  if (originAllowed(req)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
}

async function redis(command) {
  const store = storeConfig();
  if (!store) {
    const error = new Error('store_unconfigured');
    error.code = 'store_unconfigured';
    throw error;
  }
  const response = await fetch(store.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${store.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) {
    const error = new Error('store_unavailable');
    error.code = 'store_unavailable';
    throw error;
  }
  return payload.result;
}

async function firstIn(key, seconds) {
  const result = await redis(['SET', key, '1', 'EX', String(seconds), 'NX']);
  return result === 'OK';
}

const CAS_HSET = "local cur = redis.call('HGET', KEYS[1], ARGV[1]); if cur == false then cur = '' end; if cur == ARGV[2] then redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]); return 1 end; return 0";

async function casHset(field, expected, next) {
  const result = await redis(['EVAL', CAS_HSET, '1', SUBS, field, expected == null ? '' : String(expected), String(next)]);
  return Number(result) === 1;
}

function staleConfirm(record, pending) {
  if (!record || !pending?.requestedAt) return false;
  const later = (record.history || []).filter((entry) => (
    entry.action === 'unsubscribe' && entry.at && pending.requestedAt < entry.at
  ));
  if (later.length) {
    const dropped = new Set(later.flatMap((entry) => entry.topics || []));
    const topics = pending.topics || [];
    return topics.length > 0 && topics.every((topic) => dropped.has(topic));
  }
  return Boolean(record.suppressed?.all && record.unsubscribedAt && pending.requestedAt < record.unsubscribedAt);
}

async function sendMail({ to, subject, html, text, idempotencyKey }) {
  const mail = mailConfig();
  if (!mail) return false;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${mail.key}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({
      from: mail.from,
      to: [to],
      subject,
      html,
      text,
    }),
  });
  return response.ok;
}

function wrapEmail(title, bodyHtml) {
  return `<!doctype html><html><body style="margin:0;background:#050505;color:#f4efe7;font:16px/1.55 system-ui,sans-serif">
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
<p style="letter-spacing:.12em;text-transform:uppercase;font-size:12px">Erosyn</p>
<h1 style="font-size:24px">${title}</h1>
${bodyHtml}
</div></body></html>`;
}

module.exports = {
  PREFIX,
  SUBS,
  CONFIRM_TTL_SEC,
  EMAIL_RE,
  TOPICS,
  TOPIC_IDS,
  CONSENT,
  CURRENT_CONSENT,
  ALLOWED_HOSTS,
  sha256,
  hmac,
  clip,
  tag,
  normalizeEmail,
  emailKey,
  consentHash,
  newSecret,
  validSecret,
  confirmKey,
  unsubKey,
  parseTopics,
  union,
  minus,
  pushHistory,
  sendableTopics,
  provenance,
  originAllowed,
  confirmTtlSec,
  confirmLockEnabled,
  honeypotEnabled,
  usedConfirmKey,
  clientIp,
  hashIp,
  storeConfig,
  mailConfig,
  hashSecretReady,
  publicOrigin,
  parseBody,
  isOneClick,
  readRawBody,
  safeEqual,
  csv,
  hintEmail,
  applyCors,
  redis,
  firstIn,
  casHset,
  staleConfirm,
  sendMail,
  wrapEmail,
};
