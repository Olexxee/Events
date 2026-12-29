# Vybe Provider Showcase Curation

## Implementation status

Backend implementation is present on the feature branch. The Prisma migration, owner reorder/cover endpoints, transaction-level entity locking, cover invalidation, and focused unit tests are included. This remains unmerged and requires exact-head CI validation.

## Scope

Add persistent provider-controlled ordering and one cover image to the existing Provider Showcase. This is additive to the existing moderation and publication workflow. It does not change verification materials or provider approval rules.

## Data contract

- Each portfolio item has an integer `displayOrder`, scoped to its Provider Entity.
- Each portfolio item has an `isCover` boolean. At most one item per Provider Entity may have `isCover = true`.
- Existing items receive deterministic initial order based on `createdAt ASC, id ASC` (oldest first); no item is promoted to cover by migration.
- The public portfolio response returns `displayOrder` and `isCover`, and sorts by `displayOrder ASC, createdAt ASC, id ASC`.

## Provider operations

- Reorder accepts the complete ordered list of portfolio media IDs for one Provider Entity. Reject duplicate IDs, foreign IDs, missing eligible items, and stale/incomplete lists. Persist the full order in one transaction.
- Set cover accepts one portfolio media ID belonging to the authenticated Provider Entity.
- A cover candidate must be moderation-approved, published, backed by an active clean public portfolio image, and eligible under the Provider Entity's active category approvals.
- Clearing the cover is supported explicitly.
- Ownership authorization is checked server-side for every operation.

## Invalidation rules

A cover must be cleared in the same transaction when its item is withdrawn, unpublished, rejected, or taken down by a reviewer. Provider Entity suspension/closure or loss of the item's active category approval must prevent public cover delivery even if a stale cover flag remains.

## Concurrency and integrity

- Enforce at most one cover per Provider Entity with a PostgreSQL partial unique index on `provider_entity_id WHERE is_cover = TRUE`.
- Serialize reorder, cover changes, and cover-invalidating state transitions on the Provider Entity row. This prevents a concurrent publish/unpublish/review action from leaving a stale cover.
- Reorder writes are transactional and reject stale lists rather than silently dropping concurrent uploads.
- Tests cover duplicate/incomplete order payloads, persisted order, cover eligibility, and serialized cover assignment. Cross-entity/stale-list and all invalidation paths remain part of the required integration-test coverage.

## API shape

- `PUT /vybe/provider-entities/:id/portfolio/order` with `{ orderedPortfolioMediaIds: string[] }`.
- `PATCH /vybe/provider-entities/:id/portfolio/:portfolioMediaId/cover` with `{ action: "SET" | "CLEAR" }`. For `CLEAR`, the media ID identifies the current cover; clearing is idempotent when it is no longer the cover.

## Non-goals

- No client-only ordering or cover state.
- No public display of pending/rejected/taken-down media.
- No promotional reuse consent changes.
- No subscription-based boost, ranking, or guaranteed discovery placement.
- No schema changes to Verification Materials.
