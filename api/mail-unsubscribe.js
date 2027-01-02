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
    if (req.body == null || req.body === '') req.body = await ml.readRawBody(req);
    const body = ml.parseBody(req);
    const token = String(body.t || query.t || '');
    if (!ml.validSecret(token)) return res.status(400).json({ error: 'This unsubscribe link is not valid.' });

    const oneClick = ml.isOneClick(req, body);
    // A POST to the List-Unsubscribe URL is one-click only when the RFC 8058
    // field is present. A missing body must not look like a successful status read.
    if (!oneClick && query.t && !body.action) {
      return res.status(400).json({ error: 'This unsubscribe request is incomplete.' });
    }
    const action = oneClick ? 'unsubscribe' : String(body.action || 'status');
    const topic = oneClick ? 'all' : String(body.topic || 'all');
    if (!['status', 'unsubscribe'].includes(action)) return res.status(400).json({ error: 'Unknown action.' });
    if (action === 'unsubscribe' && topic !== 'all' && !ml.TOPIC_IDS.includes(topic)) {
      return res.status(400).json({ error: 'Unknown topic.' });
    }

    const emailHash = await ml.redis(['GET', ml.unsubKey(token)]);
    if (!emailHash) {
      return res.status(404).json({ error: 'This unsubscribe link is not recognized. Email erosynmusic@gmail.com and we will remove you.' });
    }

    const readRecord = async () => {
      const raw = await ml.redis(['HGET', ml.SUBS, emailHash]);
      if (!raw) return { raw: null, record: null };
      return { raw, record: JSON.parse(raw) };
    };
    let current = await readRecord();
    if (!current.record) return res.status(404).json({ error: 'This unsubscribe link is not recognized.' });
    const view = (record) => ({
      ok: true,
      status: record.status,
      email: ml.hintEmail(record.email),
      topics: ml.sendableTopics(record),
      labels: ml.TOPICS,
    });
    if (action === 'status') return res.status(200).json(view(current.record));

    const drop = topic === 'all' ? ml.TOPIC_IDS : [topic];
    let written = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      current = await readRecord();
      if (!current.record) return res.status(404).json({ error: 'This unsubscribe link is not recognized.' });
      const record = { ...current.record, history: [...(current.record.history || [])] };
      const now = new Date().toISOString();
      record.topics = ml.minus(record.topics, drop);
      record.suppressed = { all: !!record.suppressed?.all, topics: ml.union(record.suppressed?.topics, drop) };
      if (topic === 'all' || !record.topics.length) {
        record.status = 'unsubscribed';
        record.suppressed.all = true;
        record.topics = [];
      }
      if (record.status === 'unsubscribed') record.unsubscribedAt = now;
      record.rev = (Number(current.record.rev) || 0) + 1;
      ml.pushHistory(record, {
        action: 'unsubscribe',
        at: now,
        topics: drop,
        via: oneClick ? 'one-click' : 'page',
        ipHash: ml.hashSecretReady() ? ml.hashIp(ml.clientIp(req)) : '',
      });
      if (await ml.casHset(emailHash, current.raw, JSON.stringify(record))) {
        written = record;
        break;
      }
    }
    if (!written) {
      return res.status(503).json({
        error: 'Unsubscribe is unavailable. Email erosynmusic@gmail.com and we will remove you.',
        code: 'store_unavailable',
      });
    }
    const savedRaw = await ml.redis(['HGET', ml.SUBS, emailHash]);
    const saved = savedRaw ? JSON.parse(savedRaw) : null;
    const persisted = saved && (
      topic === 'all' || oneClick
        ? saved.status === 'unsubscribed' && saved.suppressed?.all
        : (saved.suppressed?.topics || []).includes(topic)
    );
    if (!persisted) {
      return res.status(503).json({
        error: 'Unsubscribe is unavailable. Email erosynmusic@gmail.com and we will remove you.',
        code: 'store_unavailable',
      });
    }
    return res.status(200).json(view(saved));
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
