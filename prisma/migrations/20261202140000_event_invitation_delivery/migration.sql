CREATE TYPE "event_invitation_delivery_status" AS ENUM ('QUEUED', 'SENT', 'FAILED', 'NOT_APPLICABLE');

ALTER TABLE "event_invitations"
  ADD COLUMN "delivery_status" "event_invitation_delivery_status" NOT NULL DEFAULT 'QUEUED',
  ADD COLUMN "delivery_sent_at" TIMESTAMPTZ(6),
  ADD COLUMN "delivery_error_code" VARCHAR(80);

-- Existing invitations have no recoverable raw token in their historical outbox payload.
-- Do not report them as queued or attempt to reconstruct a token that was never persisted.
UPDATE "event_invitations"
SET
  "delivery_status" = CASE
    WHEN "status" = 'PENDING' THEN 'FAILED'::"event_invitation_delivery_status"
    ELSE 'NOT_APPLICABLE'::"event_invitation_delivery_status"
  END,
  "delivery_error_code" = CASE
    WHEN "status" = 'PENDING' THEN 'LEGACY_TOKEN_UNAVAILABLE'
    ELSE NULL
  END;

ALTER TABLE "outbox_messages"
  ADD COLUMN "failed_at" TIMESTAMPTZ(6);

UPDATE "outbox_messages"
SET
  "failed_at" = CURRENT_TIMESTAMP,
  "last_error" = 'LEGACY_TOKEN_UNAVAILABLE'
WHERE
  "event_type" = 'EventInvitationIssued'
  AND "processed_at" IS NULL
  AND "failed_at" IS NULL
  AND NOT ("payload" ? 'encryptedToken');

CREATE INDEX "outbox_messages_delivery_ready_idx"
  ON "outbox_messages"("event_type", "processed_at", "failed_at", "available_at", "occurred_at");
