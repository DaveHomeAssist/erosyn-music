'use strict';

// Double opt-in signup. Nothing is subscribed until the recipient confirms.
// Fails closed with 503 before storing anything when mail, store, or hash secret is missing.
const ml = require('./_lib/mailing-list');

module.exports = async (req, res) => {
  ml.applyCors(req, res, 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(ml.originAllowed(req) ? 204 : 403).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!ml.originAllowed(req)) return res.status(403).json({ error: 'Origin not allowed' });

  if (!ml.mailConfig()) {
    return res.status(503).json({ error: 'Mailing list signup is not available yet.', code: 'mail_unconfigured' });
  }
  if (!ml.storeConfig()) {
    return res.status(503).json({ error: 'Mailing list storage is not available yet.', code: 'store_unconfigured' });
  }
  if (!ml.hashSecretReady()) {
    return res.status(503).json({ error: 'Mailing list signup is not available yet.', code: 'hash_unconfigured' });
  }

  const body = ml.parseBody(req);
  if (ml.clip(body.website, 200)) return res.status(200).json({ ok: true, pending: true });

  const email = ml.normalizeEmail(body.email);
  if (!ml.EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });

  const consentVersion = String(body.consentVersion || '');
  if (!ml.CONSENT[consentVersion]) return res.status(400).json({ error: 'Reload the page and try again.' });

  const topics = ml.parseTopics(body.topics);
  if (!topics) return res.status(400).json({ error: 'Pick at least one topic.' });

  try {
    const ipHash = ml.hashIp(ml.clientIp(req));
    if (!(await ml.firstIn(`${ml.PREFIX}rl:signup:${ipHash}`, 60))) {
      res.setHeader('Retry-After', '60');
      return res.status(429).json({ error: 'Please wait a moment and try again.' });
    }

    const emailHash = ml.emailKey(email);
    if (!(await ml.firstIn(`${ml.PREFIX}cool:${emailHash}`, 3600))) {
      return res.status(200).json({ ok: true, pending: true });
    }

    const token = ml.newSecret();
    const requestedAt = new Date().toISOString();
    const pending = {
      email,
      emailHash,
      topics,
      consentVersion,
      consentTextSha256: ml.consentHash(consentVersion),
      source: ml.provenance(body),
      requestedAt,
      requestId: ml.sha256(token).slice(0, 16),
      ipHash,
    };
    await ml.redis(['SET', ml.confirmKey(token), JSON.stringify(pending), 'EX', String(ml.CONFIRM_TTL_SEC)]);

    const origin = ml.publicOrigin(req);
    const link = `${origin}/mail/confirm.html#${token}`;
    const list = topics.map((id) => ml.TOPICS[id]).join(', ');
    const emailed = await ml.sendMail({
      to: email,
      subject: 'Confirm your Erosyn mailing list signup',
      idempotencyKey: `erosyn-ml-confirm-${ml.sha256(token)}`,
      html: ml.wrapEmail(
        'Confirm your signup.',
        `<p>Someone asked to join the Erosyn mailing list with this address for: ${list}.</p><p><a href="${link}">Review and confirm your signup</a></p><p>This link expires in 24 hours. Nothing is added until you press Confirm. If you did not request this, ignore this email.</p>`,
      ),
      text: `Confirm your Erosyn mailing list signup (${list}): ${link}\nThe link expires in 24 hours. You must press Confirm on the page to join. If you did not request this, ignore this email.`,
    });
    if (!emailed) {
      await ml.redis(['DEL', ml.confirmKey(token), `${ml.PREFIX}cool:${emailHash}`]);
      return res.status(503).json({ error: 'Confirmation email could not be sent. Try again shortly.', code: 'mail_failed' });
    }
    return res.status(200).json({ ok: true, pending: true });
  } catch (error) {
    if (error.code === 'store_unconfigured') {
      return res.status(503).json({ error: 'Mailing list storage is not available yet.', code: 'store_unconfigured' });
    }
    return res.status(503).json({ error: 'Mailing list signup is unavailable. Try again shortly.', code: 'store_unavailable' });
  }
};
