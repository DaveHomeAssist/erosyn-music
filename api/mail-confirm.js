'use strict';

// Confirmation is an explicit POST. Opening the page or a link preview does not subscribe.
const ml = require('./_lib/mailing-list');

module.exports = async (req, res) => {
  ml.applyCors(req, res, 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(ml.originAllowed(req) ? 204 : 403).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!ml.originAllowed(req)) return res.status(403).json({ error: 'Origin not allowed' });
  if (!ml.storeConfig()) {
    return res.status(503).json({ error: 'Confirmation is not available yet.', code: 'store_unconfigured' });
  }

  const token = String(ml.parseBody(req).token || '');
  if (!ml.validSecret(token)) return res.status(400).json({ error: 'This confirmation link is not valid.' });

  try {
    const ipHash = ml.hashSecretReady() ? ml.hashIp(ml.clientIp(req)) : ml.sha256(ml.clientIp(req));
    if (!(await ml.firstIn(`${ml.PREFIX}rl:confirm:${ipHash}`, 2))) {
      return res.status(429).json({ error: 'Please wait a moment and try again.' });
    }

    const key = ml.confirmKey(token);
    const raw = await ml.redis(['GET', key]);
    if (!raw) return res.status(410).json({ error: 'This link has expired or was already used. Request a new one if needed.' });

    const lock = `${key}:lock`;
    if (!(await ml.firstIn(lock, 90))) {
      return res.status(409).json({ error: 'Confirmation is already in progress. Try again shortly.' });
    }

    try {
      const pendingRaw = await ml.redis(['GET', key]);
      if (!pendingRaw) return res.status(410).json({ error: 'This link has expired or was already used.' });
      const pending = JSON.parse(pendingRaw);
      if (!pending.emailHash || !Array.isArray(pending.topics) || !pending.consentVersion) {
        await ml.redis(['DEL', key]);
        return res.status(410).json({ error: 'This link is from an older form. Request a new one on the site.' });
      }

      const prevRaw = await ml.redis(['HGET', ml.SUBS, pending.emailHash]);
      const prev = prevRaw ? JSON.parse(prevRaw) : null;
      if (prev?.unsubscribedAt && pending.requestedAt < prev.unsubscribedAt) {
        await ml.redis(['DEL', key]);
        return res.status(409).json({
          error: 'You unsubscribed after this link was sent, so it no longer works. Sign up again to join.',
          suppressed: true,
        });
      }

      const now = new Date().toISOString();
      const record = prev || {
        v: 1,
        email: pending.email,
        emailHash: pending.emailHash,
        createdAt: pending.requestedAt,
        topics: [],
        suppressed: { all: false, topics: [] },
        history: [],
      };
      const already = (record.history || []).some((entry) => entry.requestId === pending.requestId);
      record.email = pending.email;
      record.topics = ml.union(record.topics, pending.topics);
      record.suppressed = { all: false, topics: ml.minus(record.suppressed?.topics, pending.topics) };
      record.status = 'confirmed';
      record.firstConfirmedAt ||= now;
      record.lastConfirmedAt = now;
      if (!record.unsubToken) {
        record.unsubToken = ml.newSecret();
        await ml.redis(['SET', ml.unsubKey(record.unsubToken), pending.emailHash]);
      }
      if (!already) {
        ml.pushHistory(record, {
          action: 'confirm',
          requestId: pending.requestId,
          requestedAt: pending.requestedAt,
          confirmedAt: now,
          topics: pending.topics,
          consentVersion: pending.consentVersion,
          consentTextSha256: pending.consentTextSha256,
          source: pending.source,
          ipHash: pending.ipHash || '',
        });
      }
      await ml.redis(['HSET', ml.SUBS, pending.emailHash, JSON.stringify(record)]);
      await ml.redis(['DEL', key]);
      const origin = ml.publicOrigin(req);
      return res.status(200).json({
        ok: true,
        confirmed: true,
        topics: ml.sendableTopics(record),
        unsubscribeUrl: `${origin}/mail/unsubscribe.html#${record.unsubToken}`,
      });
    } finally {
      await ml.redis(['DEL', lock]).catch(() => {});
    }
  } catch (error) {
    if (error.code === 'store_unconfigured') {
      return res.status(503).json({ error: 'Confirmation is not available yet.', code: 'store_unconfigured' });
    }
    return res.status(503).json({ error: 'Confirmation is unavailable. Try again shortly.', code: 'store_unavailable' });
  }
};
