# Erosyn mailing list

Public signup and a private subscriber store for erosynmusic.com. This list is separate from every other project. Storage keys use the `erosyn:ml:` prefix only.

## What a visitor sees

- Homepage Contact view and `/links/` have the same form: email, New releases, Shows, and the consent line `erosyn-ml-2027-01-02`.
- Signup asks for a confirmation email. Nothing is added until Confirm is pressed on `/mail/confirm.html`.
- `/mail/unsubscribe.html` can stop one topic or everything. Opening the page changes nothing.
- Confirm and unsubscribe pages still load Vercel Web Analytics and Speed Insights. `/js/mail-token.js` keeps the token in memory, strips it from the address bar before analytics sends, and redacts `t=` or a token hash in `beforeSend`. `/mail/` is served with `Referrer-Policy: no-referrer`.
- If mail or storage is not configured, the form says so, stores nothing, and offers `mailto:erosynmusic@gmail.com`.

## Fail closed

Signup returns 503 and writes nothing when any of these is missing:

- `RESEND_API_KEY`
- `EROSYN_MAIL_FROM`
- `EROSYN_MAIL_REDIS_URL`
- `EROSYN_MAIL_REDIS_TOKEN`
- `EROSYN_MAIL_HASH_SECRET`

Confirm and unsubscribe return 503 when the Redis REST pair is missing. The staff export also needs `EROSYN_MAIL_ADMIN_TOKEN`.

No env vars, stores or mail accounts were created for this change.

## Store

Use an Upstash Redis REST database (or copy a Vercel KV REST URL and token into the Erosyn names). Do not point these variables at another project's database.

| Key | Purpose |
| --- | --- |
| `erosyn:ml:subs` | Hash of subscriber records, field = SHA-256 of the normalized address |
| `erosyn:ml:confirm:<sha256(token)>` | Pending double opt-in. No expiry unless `EROSYN_MAIL_CONFIRM_TTL_SEC` is set |
| `erosyn:ml:confirm-used:<sha256(token)>` | Marks a confirm token as used. A later click re-reads the current record: still confirmed returns the current topics; unsubscribed returns an honest error, never a false confirm |
| `erosyn:ml:unsub:<sha256(token)>` | Stable unsubscribe token lookup |

Each confirmed record keeps status, topics, suppression, the raw unsubscribe token, and the full consent history (version, text hash, time, page, form, UTM, hashed IP). Nothing is trimmed. The hashed IP is consent provenance only. It is not used as a rate-limit key.

## Unsubscribe token storage

Confirm tokens are stored only as SHA-256 keys. The raw unsubscribe token stays on the subscriber record, and the used-confirm cache and staff export can include the matching unsubscribe URL. That lets a later email reuse the same working link. A store or export leak would expose that token. Dave has not chosen whether to keep this or mint a new token on each later send, so this pull request leaves the current behavior unchanged.

A per-topic unsubscribe does not cancel a pending confirmation for a different topic. A pending confirmation is refused only when every topic it asked for was unsubscribed after that request.

## Optional switches (off by default)

These are not enforced unless Dave sets them:

- `EROSYN_MAIL_CONFIRM_TTL_SEC`: expire a pending confirm link after this many seconds
- `EROSYN_MAIL_CONFIRM_LOCK=1`: 90-second lock so two confirms of the same token cannot overlap
- `EROSYN_MAIL_HONEYPOT=1`: treat a filled hidden `website` field as a bot and skip storing

## Mail

Confirmation mail goes through Resend. `EROSYN_MAIL_FROM` must be a verified sender. This change does not send mail by itself.

A future broadcast must read sendable topics and put `/api/mail-unsubscribe?t=` in `List-Unsubscribe`, with `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. The one-click handler accepts both `application/x-www-form-urlencoded` and `multipart/form-data`.

RFC 8058 puts the unsubscribe token in that HTTPS URL, so a Vercel request log can record `?t=`. Confirm and preference-page links keep the token in the hash, which browsers do not send to the server. This repo does not change Vercel log settings.

## Staff export

`GET /api/mail-subscribers` or `?format=csv` with `Authorization: Bearer <EROSYN_MAIL_ADMIN_TOKEN>`. Responses use `Cache-Control: no-store`. There is no static subscriber file.

## Env vars

See `.env.example`. Setting them is a Vercel project change and is outside this pull request.
