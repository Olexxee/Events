CREATE INDEX "ticket_holds_status_expires_at_idx"
ON "ticket_holds"("status", "expires_at");
