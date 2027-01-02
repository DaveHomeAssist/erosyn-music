'use strict';

// Staff-only subscriber export. Never a static file. Cache-Control: no-store.
const ml = require('./_lib/mailing-list');

function bearer(req) {
  const header = String(req.headers.authorization || '');
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const admin = process.env.EROSYN_MAIL_ADMIN_TOKEN || '';
  if (!admin) {
    return res.status(503).json({ error: 'Subscriber export is not configured.', code: 'admin_unconfigured' });
  }
  if (!ml.storeConfig()) {
    return res.status(503).json({ error: 'Subscriber storage is not configured.', code: 'store_unconfigured' });
  }

  try {
    const presented = bearer(req);
    if (!presented || !ml.safeEqual(presented, admin)) {
      const ipHash = ml.hashSecretReady() ? ml.hashIp(ml.clientIp(req)) : ml.sha256(ml.clientIp(req));
      if (!(await ml.firstIn(`${ml.PREFIX}rl:admin-fail:${ipHash}`, 5))) {
        return res.status(429).json({ error: 'Please wait a moment and try again.' });
      }
      return res.status(401).json({ error: 'Admin token required.' });
    }

    const flat = (await ml.redis(['HGETALL', ml.SUBS])) || [];
    const rows = [];
    for (let i = 0; i < flat.length; i += 2) {
      const record = JSON.parse(flat[i + 1]);
      const last = (record.history || []).filter((entry) => entry.action === 'confirm').at(-1) || {};
      rows.push({
        email: record.email,
        status: record.status,
        topics: record.topics || [],
        sendable: ml.sendableTopics(record),
        suppressedAll: !!record.suppressed?.all,
        suppressedTopics: record.suppressed?.topics || [],
        createdAt: record.createdAt || '',
        firstConfirmedAt: record.firstConfirmedAt || '',
        lastConfirmedAt: record.lastConfirmedAt || '',
        unsubscribedAt: record.unsubscribedAt || '',
        consentVersion: last.consentVersion || '',
        consentTextSha256: last.consentTextSha256 || '',
        lastSource: last.source
          ? [last.source.page, last.source.formId, last.source.utm?.source, last.source.utm?.medium, last.source.utm?.campaign].join('|')
          : '',
        ipHash: last.ipHash || '',
        unsubscribeUrl: record.unsubToken ? `${ml.publicOrigin(req)}/mail/unsubscribe.html#${record.unsubToken}` : '',
        oneClickUrl: record.unsubToken ? `${ml.publicOrigin(req)}/api/mail-unsubscribe?t=${record.unsubToken}` : '',
        history: record.history || [],
      });
    }
    rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

    const query = req.query || {};
    if (query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="erosyn-subscribers.csv"');
      const flatRows = rows.map((row) => ({
        ...row,
        topics: row.topics.join(' '),
        sendable: row.sendable.join(' '),
        suppressedTopics: row.suppressedTopics.join(' '),
        history: row.history.length,
      }));
      const body = ml.csv(flatRows, [
        'email', 'status', 'sendable', 'topics', 'suppressedAll', 'suppressedTopics',
        'createdAt', 'firstConfirmedAt', 'lastConfirmedAt', 'unsubscribedAt',
        'consentVersion', 'consentTextSha256', 'lastSource', 'ipHash',
        'unsubscribeUrl', 'oneClickUrl', 'history',
      ]);
      res.statusCode = 200;
      if (typeof res.send === 'function') return res.send(body);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      return res.end(body);
    }
    return res.status(200).json({
      count: rows.length,
      sendable: rows.filter((row) => row.sendable.length).length,
      subscribers: rows,
    });
  } catch (error) {
    if (error.code === 'store_unconfigured') {
      return res.status(503).json({ error: 'Subscriber storage is not configured.', code: 'store_unconfigured' });
    }
    return res.status(503).json({ error: 'Subscriber export is unavailable.', code: 'store_unavailable' });
  }
};
