# Erosyn mailing list

Public signup and a private subscriber store for erosynmusic.com. This list is separate from every other project. Storage keys use the `erosyn:ml:` prefix only.

## What a visitor sees

- Homepage Contact view and `/links/` have the same form: email, New releases, Shows, and the consent line `erosyn-ml-2027-01-02`.
- Signup asks for a confirmation email. Nothing is added until Confirm is pressed on `/mail/confirm.html`.
- `/mail/unsubscribe.html` can stop one topic or everything. Opening the page changes nothing.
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
| `erosyn:ml:confirm:<sha256(token)>` | Pending double opt-in, 24 hour TTL |
| `erosyn:ml:unsub:<sha256(token)>` | Stable unsubscribe token lookup |
| `erosyn:ml:rl:*` | Hashed-IP rate limits |
| `erosyn:ml:cool:<emailHash>` | Per-address confirmation cooldown |

Each confirmed record keeps status, topics, suppression, a stable unsubscribe token, and a consent history (version, text hash, time, page, form, UTM, hashed IP).

## Mail

Confirmation mail goes through Resend. `EROSYN_MAIL_FROM` must be a verified sender. This change does not send mail by itself.

A future broadcast must read sendable topics and put `/api/mail-unsubscribe?t=` in `List-Unsubscribe`, with `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.

## Staff export

`GET /api/mail-subscribers` or `?format=csv` with `Authorization: Bearer <EROSYN_MAIL_ADMIN_TOKEN>`. Responses use `Cache-Control: no-store`. There is no static subscriber file.

## Env vars

See `.env.example`. Setting them is a Vercel project change and is outside this pull request.
