'use strict';

// Confirmation is an explicit POST. Opening the page or a link preview does not subscribe.
// Subscriber writes use compare-and-set so a late confirm cannot overwrite an unsubscribe.
const ml = require('./_lib/mailing-list');

function buildConfirmed(prev, pending, now) {
  const record = prev ? { ...prev, history: [...(prev.history || [])] } : {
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
  record.rev = (Number(prev?.rev) || 0) + 1;
  return { record, already };
}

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

  const replayUsed = async () => {
    const usedRaw = await ml.redis(['GET', ml.usedConfirmKey(token)]);
    if (!usedRaw) return null;
    const used = JSON.parse(usedRaw);
    let emailHash = used.emailHash || '';
    if (!emailHash && used.unsubscribeUrl) {
      const match = String(used.unsubscribeUrl).match(/#([a-f0-9]{64})$/);
      if (match) emailHash = await ml.redis(['GET', ml.unsubKey(match[1])]) || '';
    }
    const currentRaw = emailHash ? await ml.redis(['HGET', ml.SUBS, emailHash]) : null;
    const current = currentRaw ? JSON.parse(currentRaw) : null;
    if (!current || current.status !== 'confirmed' || current.suppressed?.all) {
      return res.status(409).json({
        error: 'This confirmation link was already used. You are not subscribed now. Sign up again to join.',
        confirmed: false,
      });
    }
    const origin = ml.publicOrigin(req);
    return res.status(200).json({
      ok: true,
      confirmed: true,
      topics: ml.sendableTopics(current),
      unsubscribeUrl: `${origin}/mail/unsubscribe.html#${current.unsubToken}`,
    });
  };

  try {
    const key = ml.confirmKey(token);
    const raw = await ml.redis(['GET', key]);
    if (!raw) {
      const replayed = await replayUsed();
      if (replayed) return replayed;
      return res.status(410).json({
        error: 'This confirmation link is no longer pending. Sign up again on the site to get a new link.',
        retry: true,
      });
    }

    const lock = `${key}:lock`;
    if (ml.confirmLockEnabled() && !(await ml.firstIn(lock, 90))) {
      return res.status(409).json({ error: 'Confirmation is already in progress. Try again shortly.' });
    }

    try {
      const pendingRaw = await ml.redis(['GET', key]);
      if (!pendingRaw) {
        const replayed = await replayUsed();
        if (replayed) return replayed;
        return res.status(410).json({
          error: 'This confirmation link is no longer pending. Sign up again on the site to get a new link.',
          retry: true,
        });
      }
      const pending = JSON.parse(pendingRaw);
      if (!pending.emailHash || !Array.isArray(pending.topics) || !pending.consentVersion) {
        await ml.redis(['DEL', key]);
        return res.status(410).json({ error: 'This link is from an older form. Request a new one on the site.' });
      }

      const refuseStale = async () => {
        await ml.redis(['DEL', key]);
        return res.status(409).json({
          error: 'You unsubscribed after this link was sent, so it no longer works. Sign up again to join.',
          suppressed: true,
        });
      };

      let written = null;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const prevRaw = await ml.redis(['HGET', ml.SUBS, pending.emailHash]);
        const prev = prevRaw ? JSON.parse(prevRaw) : null;
        if (ml.staleConfirm(prev, pending)) return refuseStale();

        const now = new Date().toISOString();
        const { record, already } = buildConfirmed(prev, pending, now);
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

        const latestRaw = await ml.redis(['HGET', ml.SUBS, pending.emailHash]);
        const latest = latestRaw ? JSON.parse(latestRaw) : null;
        if (ml.staleConfirm(latest, pending)) return refuseStale();
        if ((latestRaw || null) !== (prevRaw || null)) continue;

        if (await ml.casHset(pending.emailHash, prevRaw, JSON.stringify(record))) {
          written = record;
          break;
        }
      }

      if (!written) {
        const latestRaw = await ml.redis(['HGET', ml.SUBS, pending.emailHash]);
        const latest = latestRaw ? JSON.parse(latestRaw) : null;
        if (ml.staleConfirm(latest, pending)) return refuseStale();
        return res.status(503).json({ error: 'Confirmation is unavailable. Try again shortly.', code: 'store_unavailable' });
      }

      const origin = ml.publicOrigin(req);
      const result = {
        ok: true,
        confirmed: true,
        topics: ml.sendableTopics(written),
        unsubscribeUrl: `${origin}/mail/unsubscribe.html#${written.unsubToken}`,
      };
      await ml.redis(['SET', ml.usedConfirmKey(token), JSON.stringify({ emailHash: pending.emailHash, ...result })]);
      await ml.redis(['DEL', key]);
      return res.status(200).json(result);
    } finally {
      if (ml.confirmLockEnabled()) await ml.redis(['DEL', lock]).catch(() => {});
    }
  } catch (error) {
    if (error.code === 'store_unconfigured') {
      return res.status(503).json({ error: 'Confirmation is not available yet.', code: 'store_unconfigured' });
    }
    return res.status(503).json({ error: 'Confirmation is unavailable. Try again shortly.', code: 'store_unavailable' });
  }
};
