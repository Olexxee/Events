# Email delivery and event invitations

## Provider configuration

The shared email service is used by identity verification, password reset and event invitations.

- `EMAIL_PROVIDER=auto` prefers Resend when `RESEND_API_KEY` is present; otherwise it falls back to Nodemailer SMTP when `SMTP_HOST` is configured. If both are configured, Resend wins.
- `EMAIL_PROVIDER=smtp` forces SMTP and requires `SMTP_HOST`.
- `EMAIL_PROVIDER=resend` forces Resend and requires `RESEND_API_KEY`.

For SMTP, configure:

| Variable        | Meaning                                                 |
| --------------- | ------------------------------------------------------- |
| `SMTP_HOST`     | SMTP server hostname                                    |
| `SMTP_PORT`     | Port; normally 587 for STARTTLS or 465 for implicit TLS |
| `SMTP_SECURE`   | `false` for 587, `true` for 465                         |
| `SMTP_USER`     | Optional SMTP username; must be paired with password    |
| `SMTP_PASSWORD` | Optional SMTP password                                  |
| `EMAIL_FROM`    | Verified sender identity                                |

Use a sender address/domain authorized by the email provider. The application does not invent SMTP credentials or silently claim a message was sent.

## Invitation token handling

New invitation tokens are generated randomly. The database stores only the SHA-256 token digest on `event_invitations`. The transactional outbox payload contains an AES-256-GCM encrypted copy so the worker can send the link after the database transaction commits.

Configure `EVENT_INVITATION_TOKEN_ENCRYPTION_KEY` as a base64-encoded 32-byte key. Generate one with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Keep this key stable and secret. Do not rotate it while queued invitation messages still depend on it. The encryption uses the invitation ID as authenticated additional data, preventing a ciphertext from being moved to another invitation.

The organizer API never returns the raw token. The worker places it in the URL fragment (`#token=...`), not a query parameter, to keep it out of normal HTTP request logs and referrer headers. The frontend acceptance page must read the fragment, immediately clear it from browser history, then call the authenticated backend acceptance endpoint:

`POST /api/v1/event-invitations/:token/accept`

The recipient must be an existing, active, email-verified Events account. Invitations do not create accounts.

## Outbox worker and delivery states

The API process starts the outbox worker by default. Configure:

- `OUTBOX_WORKER_ENABLED=true` to run it; set false to disable it.
- `OUTBOX_POLL_INTERVAL_MS=5000` for the polling interval (allowed range: 1,000–60,000 ms).

The worker handles `EventInvitationIssued` messages and sweeps expired invitations and grants once per minute. It claims invitation messages using PostgreSQL `FOR UPDATE SKIP LOCKED` and a five-minute lease, so multiple API instances can share the queue. Delivery retries use exponential backoff (1 minute, 5 minutes, 15 minutes, 1 hour, 6 hours, 12 hours, then 24 hours), with eight total attempts. After terminal failure, the invitation is marked `FAILED`; an owner/admin can request a manual resend up to three times per 24 hours.

Invitation list responses expose:

- `deliveryStatus`: `QUEUED`, `SENT`, `FAILED` or `NOT_APPLICABLE`
- `deliverySentAt`: when the provider accepted the message
- `deliveryErrorCode`: a safe machine-readable code, never raw SMTP/provider output

`SENT` means the configured provider accepted the message. It does not prove inbox delivery, inbox placement or that the recipient opened it.

SMTP and the database cannot participate in one atomic transaction. Delivery is therefore at-least-once: if a process stops after the provider accepts a message but before the outbox row is marked processed, a retry can send a duplicate. The worker never logs raw invitation tokens or provider response bodies.

## Legacy invitations

Before this dispatcher existed, invitation outbox records did not contain recoverable token material. The migration marks those pending invitations as `FAILED` with `LEGACY_TOKEN_UNAVAILABLE`; it does not attempt to reconstruct tokens. Revoke a legacy pending invitation and issue a new one to create a deliverable invitation.
