'use strict';

// Tokenized unsubscribe. GET never changes a record. Opening the page changes nothing.
// RFC 8058 one-click: POST ?t= with List-Unsubscribe=One-Click unsubscribes from everything.
const ml = require('./_lib/mailing-list');

module.exports = async (req, res) => {
  ml.applyCors(req, res, 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const query = req.query || {};
  if (req.method === 'GET') {
    const token = ml.validSecret(query.t) ? query.t : '';
    const origin = ml.publicOrigin(req);
    res.setHeader('Location', `${origin}/mail/unsubscribe.html${token ? `#${token}` : ''}`);
    return res.status(303).end();
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!ml.storeConfig()) {
    return res.status(503).json({
      error: 'Unsubscribe is not available yet. Email erosynmusic@gmail.com and we will remove you.',
      code: 'store_unconfigured',
    });
  }

  try {
    const body = ml.parseBody(req);
    const token = String(body.t || query.t || '');
    if (!ml.validSecret(token)) return res.status(400).json({ error: 'This unsubscribe link is not valid.' });

    const oneClick = body['List-Unsubscribe'] === 'One-Click';
    const action = oneClick ? 'unsubscribe' : String(body.action || 'status');
    const topic = oneClick ? 'all' : String(body.topic || 'all');
    if (!['status', 'unsubscribe'].includes(action)) return res.status(400).json({ error: 'Unknown action.' });
    if (action === 'unsubscribe' && topic !== 'all' && !ml.TOPIC_IDS.includes(topic)) {
      return res.status(400).json({ error: 'Unknown topic.' });
    }

    const emailHash = await ml.redis(['GET', ml.unsubKey(token)]);
    if (!emailHash) {
      const ipHash = ml.hashSecretReady() ? ml.hashIp(ml.clientIp(req)) : ml.sha256(ml.clientIp(req));
      if (!(await ml.firstIn(`${ml.PREFIX}rl:unsub-fail:${ipHash}`, 2))) {
        return res.status(429).json({ error: 'Please wait a moment and try again.' });
      }
      return res.status(404).json({ error: 'This unsubscribe link is not recognized. Email erosynmusic@gmail.com and we will remove you.' });
    }

    const raw = await ml.redis(['HGET', ml.SUBS, emailHash]);
    if (!raw) return res.status(404).json({ error: 'This unsubscribe link is not recognized.' });
    const record = JSON.parse(raw);
    const view = () => ({
      ok: true,
      status: record.status,
      email: ml.hintEmail(record.email),
      topics: ml.sendableTopics(record),
      labels: ml.TOPICS,
    });
    if (action === 'status') return res.status(200).json(view());

    const now = new Date().toISOString();
    const drop = topic === 'all' ? ml.TOPIC_IDS : [topic];
    record.topics = ml.minus(record.topics, drop);
    record.suppressed = { all: !!record.suppressed?.all, topics: ml.union(record.suppressed?.topics, drop) };
    if (topic === 'all' || !record.topics.length) {
      record.status = 'unsubscribed';
      record.suppressed.all = true;
      record.topics = [];
    }
    record.unsubscribedAt = now;
    ml.pushHistory(record, {
      action: 'unsubscribe',
      at: now,
      topics: drop,
      via: oneClick ? 'one-click' : 'page',
      ipHash: ml.hashSecretReady() ? ml.hashIp(ml.clientIp(req)) : '',
    });
    await ml.redis(['HSET', ml.SUBS, emailHash, JSON.stringify(record)]);
    return res.status(200).json(view());
  } catch (error) {
    if (error.code === 'store_unconfigured') {
      return res.status(503).json({
        error: 'Unsubscribe is not available yet. Email erosynmusic@gmail.com and we will remove you.',
        code: 'store_unconfigured',
      });
    }
    return res.status(503).json({
      error: 'Unsubscribe is unavailable. Email erosynmusic@gmail.com and we will remove you.',
      code: 'store_unavailable',
    });
  }
};
