# Vybe Provider Verification Materials — B2.1 Design

**Status:** Design proposal; implementation and production migration not yet authorized  
**Baseline:** `main` after PR #152 (merge commit `b4801e5ac99b909104cf399d6ff63048ceb16656`)  
**Scope:** Inventory verification materials ownership for Organization-backed and Provider Entity-backed provider profiles.

## 1. Objective

Make inventory verification materials usable by either supported provider owner without creating a second evidence system or weakening upload, malware scanning, storage, authorization, audit, or evidence supersession controls.

The common ownership boundary is `VybeProviderProfile`. A profile has exactly one owner: an Organization or a Provider Entity. New inventory verification materials should therefore be scoped to the provider profile, while media assets retain their existing explicit owner columns (`organizationId` or `providerEntityId`).

This phase does not enable Entity-owned inventory mutations by itself. It establishes the evidence and media boundary required by later inventory slices.

## 2. Verified current state

### Inventory verification materials ledger

- `VybeInventoryEvidence.organizationId` is required and has an Organization foreign key.
- The ledger stores resource type/id, evidence purpose, media asset, status, creator and supersession timestamp.
- A partial unique index permits only one ACTIVE record per resource type, resource ID and purpose.
- Historical stock movement and quantity-allocation references were migrated into `LEGACY_UNVERIFIED` evidence rows. The old reference columns were then removed.
- Existing accommodation allocation evidence also uses this ledger.

### Verification materials media

- `MediaAsset` already supports nullable `organizationId` and `providerEntityId`.
- Verification materials upload currently requires `organizationId` in its validator and service.
- `createPendingMediaAsset`, `activateMediaAsset`, and `assertPrivateEvidenceAssets` are Organization-only.
- Organization evidence upload is scanned with ClamAV, stored as authenticated Cloudinary media, verified against remote metadata, and delivered through a private download path.
- Entity portfolio media has a separate Entity-authorized upload path, but it is PUBLIC_MEDIA portfolio content, not private inventory verification materials. It must not be repurposed as evidence.
- The existing verification materials validator checks active owner, uploader OWNER/ADMIN membership, storage metadata, scan status, purpose, format, and duplicate attachment. These controls must remain.

### Important gap

Changing only the evidence ledger is insufficient. The verification materials upload pipeline and asset assertion still require Organization ownership. Both layers must be changed together.

## 3. Proposed ownership contract

### 3.1 Provider profile is the canonical new evidence scope

For all new inventory verification materials, use `providerProfileId` as the canonical ownership scope.

- Organization-backed profile: its Organization is the accountable owner.
- Entity-backed profile: its Provider Entity is the accountable owner.
- The shared provider-principal resolver authorizes the acting user against that profile.
- Do not accept both owner IDs from a caller.
- Do not accept a caller-supplied `organizationId` or `providerEntityId` as proof of authority.
- Resolve the profile and owner from the database, then compare the uploaded asset's owner to that resolved owner.

The ledger should gain a nullable `providerProfileId` for backward compatibility. Existing rows retain their historical `organizationId`; new rows use `providerProfileId`. The old Organization column becomes nullable, not deleted. This avoids a bulk rewrite of historical evidence and gives new records one canonical provider scope.

For new writes:
- `providerProfileId` is required.
- `organizationId` is NULL.
- The media asset must belong to the exact owner represented by that profile.
- Resource type/id must resolve to a resource under the same profile.

For legacy reads:
- Existing rows with `providerProfileId IS NULL` remain readable through their existing Organization ownership and resource relationship.
- No existing row is reassigned based on inference.
- Supersession of legacy evidence must be explicitly defined: the preferred behavior is to supersede only within the same resource/purpose after verifying that the legacy row belongs to the same provider profile. Never supersede by resource ID alone without checking ownership.

### 3.2 Media asset owner columns remain explicit

Do not replace `MediaAsset.organizationId` and `MediaAsset.providerEntityId` with a generic owner ID in this phase.

A new verification materials upload accepts a `providerProfileId` and authenticated principal. The service resolves the profile:
- Organization profile: create the pending asset with `organizationId` set and `providerEntityId = NULL`.
- Entity profile: create the pending asset with `providerEntityId` set and `organizationId = NULL`.

A database check constraint should enforce exactly one of these owner columns for assets in the verification materials purpose/scope. First inspect current constraints and existing rows; do not assume all media assets satisfy this shape.

### 3.3 Uploader authorization

- Organization-backed profile: retain active Organization OWNER/ADMIN uploader authorization.
- Entity-backed profile: require the authenticated user to be the Entity's accountable controller under the existing individual-owner/business-representative policy.
- No implicit staff/team authorization.
- Require the owner lifecycle state permitted for verification materials upload. The exact allowed Entity statuses must be selected deliberately; do not copy portfolio-media statuses without reviewing the application workflow.
- Require an authenticated user principal. Service principals are denied.

## 4. Upload and validation behavior to preserve

The Entity path must use the same verification materials pipeline as Organization uploads:

1. Rate limit before accepting upload work.
2. Enforce the existing one-file, 10 MiB request limits.
3. Verify file signatures, not only client MIME types.
4. Accept only PDF, JPEG and PNG.
5. Scan with ClamAV before remote storage.
6. Store in Cloudinary as authenticated media; never expose a public URL.
7. Verify remote public ID, resource type, delivery type, format, asset ID and byte size.
8. Finalize the media asset only after verification.
9. Mark infected files as infected/rejected; clean up remote assets on failure.
10. Keep private download delivery authenticated, short-lived, no-store and content-type constrained.
11. Reject reused assets and assets already attached to another evidence record.
12. Preserve audit logging and rate-limit behavior.

Do not reuse the public Provider Portfolio upload path. Portfolio images have different access, moderation and publication semantics.

## 5. Proposed schema migration

This is a proposal only; exact SQL must be generated after reconciliation.

### Evidence ledger

- Add nullable `provider_profile_id UUID`.
- Make `organization_id` nullable while retaining its foreign key.
- Add a foreign key from `provider_profile_id` to `vybe_provider_profiles(id)`.
- Add an index supporting provider profile/resource/status lookups.
- Keep the existing active-resource-purpose uniqueness rule.
- Keep legacy rows unchanged with `provider_profile_id = NULL` and their existing `organization_id`.
- Add a shape check preventing a new row from having both ownership columns set. Historical rows remain Organization-owned; new rows are profile-owned.

### Media assets

- Retain existing owner columns and FKs.
- Confirm or add a partial check for verification materials assets requiring exactly one owner column.
- Confirm verification materials assets cannot have a public `secure_url`, must be scanned clean before ACTIVE, and have the required purpose.
- Add no provider-profile column to MediaAsset unless later evidence demonstrates a genuine need; the profile-to-owner relation is already resolvable.

### Resource ownership

Evidence creation must verify the resource's provider profile:
- `INVENTORY_ALLOCATION`: allocation → pool → offering → provider profile.
- `STOCK_MOVEMENT`: movement → balance/variant/location → provider profile.
- Accommodation and time-slot resource types: resolve through their existing ownership chain.

This validation must be type-aware and fail closed for unknown or mismatched resources.

## 6. Read and supersession behavior

- New evidence lookup scopes by `providerProfileId`.
- Legacy evidence lookup is allowed only after resolving the provider profile's Organization and matching it to the row's legacy `organizationId`.
- A user from another provider must not discover evidence by guessing a resource ID.
- Supersession and insertion occur in the same transaction.
- The unique active evidence index remains the final concurrency guard.
- Handle uniqueness conflicts as a retry/conflict outcome; do not silently discard the competing evidence.
- Preserve `LEGACY_UNVERIFIED` history. Do not upgrade it to ACTIVE without a new verified asset.

## 7. Required read-only reconciliation before migration

Run against the intended database before creating a migration. Capture counts and anomaly samples, not private file contents.

1. Count provider profiles by owner shape: Organization only, Entity only, neither, both.
2. Count inventory verification materials by status and owner shape.
3. Identify evidence rows whose Organization does not match the profile owning the referenced resource.
4. Identify duplicate ACTIVE evidence per resource/purpose.
5. Count verification materials media assets by owner shape, purpose, access scope, status and scan status.
6. Identify verification materials assets with both/neither owner IDs.
7. Identify evidence records whose media asset owner does not match the evidence/resource owner.
8. Identify duplicate media-asset references or assets already attached elsewhere.
9. Identify resources that cannot be resolved to exactly one provider profile.
10. Confirm migration history and schema state before preparing SQL.

No production write, backfill, ownership reassignment, or cleanup is part of this reconciliation.

## 8. Test matrix

### Organization compatibility
- Organization OWNER and ADMIN can upload and attach private inventory verification materials.
- Organization MEMBER cannot upload or attach it.
- Organization-owned asset cannot be attached to another Organization's profile.
- Existing legacy evidence remains readable and unchanged.

### Provider Entity
- Individual Entity controller can upload and attach evidence when Entity status permits.
- Business Entity representative can upload and attach evidence.
- Unrelated user and service principal are denied.
- Suspended/closed Entity is denied.
- Entity-owned asset cannot be attached to another Entity or Organization profile.
- Entity cannot attach Organization-owned media, and vice versa.

### File and storage security
- MIME spoofing and malformed files rejected.
- Malware rejected and marked infected.
- Oversized and unsupported files rejected.
- Unverified Cloudinary metadata rejected.
- Verification materials never receives a public URL.
- Download remains authenticated and non-cacheable.
- Duplicate asset reuse rejected.

### Ledger integrity
- Resource must resolve to the same provider profile.
- Cross-profile resource substitution denied without existence leakage.
- Concurrent supersession leaves exactly one ACTIVE record.
- Legacy evidence remains `LEGACY_UNVERIFIED` and is not silently promoted.

## 9. Delivery boundary

B2.1 should be delivered in two reviewable steps:

1. **Design/reconciliation contract:** approve the owner model, legacy compatibility behavior, status policy, migration shape and read-only SQL.
2. **Implementation PR:** update media upload/activation/assertion, evidence ledger schema/helper, tests and additive migration only after reconciliation output has been reviewed.

No quantity inventory authorization, stock movement writes, booking provenance, subscriptions, staffing, production backfill or data cleanup is included.

## 10. Exit criteria

B2.1 is complete only when:
- Organization evidence behavior remains compatible.
- Provider Entity verification materials uses the same secure upload/download pipeline.
- Asset owner and evidence owner are verified against the same provider profile.
- Legacy evidence remains auditable and readable.
- Cross-owner attachment and resource-ID substitution are denied.
- Migration preconditions are documented and reconciled.
- GitHub Actions passes on the exact implementation PR head before merge.


## 11. Product terminology and compatibility

The product-facing term is **Verification Materials**. Do not expose legacy storage terminology or internal security classifications in UI labels, validation messages, API documentation, or provider-facing help text.

The canonical new upload route should use `/media/verification-materials/upload`. Before removing the existing `/media/private-evidence/upload` route, audit all clients and integrations. Keep a temporary compatibility alias if existing clients still depend on it; both routes must use the same authorization, rate limiting, scanning, storage and download pipeline. The old route must not remain the preferred documented route.

Existing persisted enum values such as `PRIVATE_EVIDENCE` and existing database purpose values may remain internal during this phase to avoid an unrelated destructive enum migration. They must never be surfaced as product copy. Renaming persisted values is a separate, additive compatibility migration after usage has been audited.

### Provider Entity lifecycle policy

Allow verification-material uploads for Entity statuses `DRAFT`, `SUBMITTED`, and `ACTIVE`:
- `DRAFT` and `SUBMITTED` are required because supporting materials are part of the application and review process.
- `ACTIVE` is required for ongoing inventory verification and replacement of expired or superseded materials.
- `SUSPENDED` and `CLOSED` are denied.
- Organization-backed profiles retain the existing active Organization OWNER/ADMIN policy.

This lifecycle policy applies only to uploading and attaching verification materials. It does not grant permission to publish offerings, mutate inventory, or perform stock operations.


## 12. Read-only reconciliation execution

The companion SQL package is:

`docs/sql/VYBE_PROVIDER_VERIFICATION_MATERIALS_RECONCILIATION_B2_1.sql`

Run it against the intended database using a read-only database role, preferably first against a recent production snapshot. The script opens a PostgreSQL READ ONLY transaction, applies statement and lock timeouts, and contains SELECT statements only.

Capture the complete result sets for all numbered sections. Do not redact row identifiers needed to trace mismatches, but remove personal contact details and secrets before sharing results. If any query fails because a table or enum differs from the deployed schema, stop and report the exact failing statement; do not modify the script to hide the discrepancy.

No schema migration should be authored or applied until the reconciliation output has been reviewed. The migration must preserve all existing Organization-owned rows and must not infer Provider Entity ownership for legacy rows.
