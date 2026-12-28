# Media Cleanup Outbox Implementation Plan

## Scope

Make Cloudinary cleanup after failed media uploads durable and retryable for:
- Organization-owned media uploads.
- Organization-owned Verification Materials uploads.
- Provider Entity portfolio uploads.

This phase does not change media authorization, upload validation, malware scanning policy, public/private delivery, or provider evidence lifecycle.

## Verified current behavior

The three upload services currently attempt Cloudinary deletion in their catch blocks and suppress deletion errors with `.catch(() => undefined)`. They also suppress failures while updating the corresponding pending MediaAsset row.

The shared OutboxMessage table already provides a unique deduplication key, attempts, availableAt, processedAt, failedAt, and lastError. The current worker claims only EventInvitationIssued messages, so media cleanup must be added as a separately validated event handler. No new queue infrastructure is needed.

## Design

### Durable source of truth

Use the existing MediaAsset row as the durable cleanup locator. The cleanup event payload contains only the MediaAsset ID; the worker loads the canonical publicId and resourceType from the database. Do not copy Cloudinary identifiers into a second mutable source of truth.

### Failure path

When upload finalization fails:
1. Attempt to persist the media rejection/infection state and a MediaAssetCleanupRequested outbox message in one database transaction.
2. Use a deterministic deduplication key based on the MediaAsset ID.
3. If this transaction itself fails, do not hide the failure. The original pending row remains the recovery anchor.
4. A periodic reaper finds expired PENDING_UPLOAD rows and enqueues cleanup events transactionally. This closes the gap where the database is temporarily unavailable during the original failure handler.
5. Return the original upload error to the caller. Log cleanup scheduling failures without replacing the primary error.

The reaper must not enqueue cleanup for ACTIVE assets. It must use conditional updates/claims so concurrent instances cannot create duplicate work; the unique deduplication key is the final guard.

### Worker behavior

- Claim cleanup events independently from invitation email events, using the existing SKIP LOCKED/lease pattern.
- Validate payload shape and load the MediaAsset by ID.
- Only clean assets that are not ACTIVE. An ACTIVE asset must never be deleted by this workflow.
- Call Cloudinary destroy using the stored resource type and authenticated delivery type.
- Treat Cloudinary's explicit successful deletion and explicit already-missing result as success; treat unknown responses and provider/network errors as retryable failures.
- Mark the outbox event processed only after Cloudinary confirms deletion or absence.
- Retry transient failures with bounded exponential/backoff scheduling.
- Mark permanently invalid payloads and exhausted attempts failed; retain lastError and log the asset ID and safe error code.
- Keep invitation delivery outcomes and retry behavior unchanged.

### Recovery and operational safety

- Expired pending assets are reconciled even if the request process crashed before it could enqueue cleanup.
- Repeated worker execution is safe: deleting an already absent asset is success.
- A lease expiry allows another worker to retry after process termination.
- Never log signed URLs, file contents, evidence metadata, or private material. Log only MediaAsset ID, event ID, attempt count, and a safe error code.
- No production data deletion or Cloudinary bulk deletion is part of this phase.

## Tests and acceptance criteria

1. A failed upload with successful cleanup leaves no pending cleanup event.
2. A failed upload with Cloudinary deletion failure persists a cleanup event and retry state.
3. Database failure during the request compensation path is recovered by the expired-pending-asset reaper.
4. Malware rejection preserves INFECTED/REJECTED state while scheduling physical cleanup.
5. Organization media, Verification Materials, and Provider Entity portfolio paths all use the same durable cleanup contract.
6. ACTIVE assets are never deleted by the cleanup worker.
7. Cloudinary already-missing response is idempotent success.
8. Transient provider failures retry; exhausted attempts become visible terminal failures.
9. Duplicate enqueue and concurrent workers do not cause duplicate destructive effects or corrupt event state.
10. Existing invitation outbox behavior remains unchanged.
11. The repository's normal CI workflow passes on the exact PR head commit.

## Migration policy

No Prisma schema migration is expected. The existing MediaAsset and OutboxMessage tables contain the required state. If implementation discovers a missing invariant that cannot be safely represented by existing fields, stop and document the migration requirement rather than silently changing production schema.
