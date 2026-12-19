# Vybe Provider Verification Materials — B2.1 Implementation Specification

## Status and decision boundary

This document translates the B2.1 ownership decision into an implementation sequence against the current `main` source tree.

**This is an implementation specification, not authorization to implement the schema migration.** The post-reset baseline and cross-environment read-only reconciliation remain mandatory gates. Until those outputs are reviewed, do not change Prisma schema, create a migration, backfill records, reassign ownership, or enable Provider Entity inventory mutations.

Product-facing terminology is **Verification Materials**. Existing database enum values, access-scope values, function names, and historical route identifiers may remain temporarily as internal compatibility details. Do not introduce those legacy terms into new UI copy, API descriptions, validation messages, or provider help text.

## 1. Current source facts

The following findings were verified against the current `main` branch:

| Area | Current implementation | Consequence |
|---|---|---|
| Upload route | `src/modules/media/media.routes.ts` exposes `POST /media/private-evidence/upload` and runs authentication, rate limiting, multipart parsing, processing, then the controller. | Add the canonical route without removing the old route until clients have been audited. Both routes must enter the same handler and policy pipeline. |
| Request validation | `src/modules/media/media.validators.ts` validates an `organizationId`. | New canonical requests must identify a `providerProfileId`; never accept an owner ID supplied by the client as proof of authority. |
| Multipart parsing | `src/modules/media/middleware/private-evidence-upload.middleware.ts` accepts one in-memory file, caps it at 10 MiB, and allows PDF/JPEG/PNG MIME declarations plus octet-stream. | Preserve the resource limits, but keep content-signature detection authoritative rather than trusting MIME declarations. |
| Upload processing | `src/modules/media/middleware/process-private-evidence-upload.middleware.ts` validates metadata and calls `uploadPrivateEvidence`. | Resolve the authenticated principal and provider profile before upload; pass a resolved owner scope through the pipeline. |
| Upload service | `src/modules/media/media.service.ts` detects actual format, enforces PDF/JPEG/PNG and 10 MiB, scans with ClamAV, uploads to Cloudinary as authenticated, verifies remote metadata, activates the asset, and destroys/rejects failed uploads. | Keep this single security pipeline. Generalize ownership and storage path construction without weakening its controls. |
| Media persistence | `src/modules/media/media.db.ts` creates, activates, scans, and validates private assets through Organization OWNER/ADMIN checks and an Organization ID. | Every state transition must use the same resolved owner scope and re-check authority; do not authorize only at the HTTP boundary. |
| Asset attachment | `assertPrivateEvidenceAssets` checks Organization ownership, active uploader membership, clean/active state, purpose, format, and one-time attachment across provider and inventory evidence. | Add Provider Profile-aware checks while retaining the Organization branch for historical records. |
| Inventory ledger | `src/modules/vybe-inventory/vybe-inventory-evidence.db.ts` requires `organizationId`, validates the asset, supersedes matching active rows, and creates a new active row. | New rows need a Provider Profile scope; supersession must be constrained to that same profile and resource. |
| Provider Entity portfolio | The separate portfolio path creates Entity-owned `MediaAsset` rows and authorizes the Entity through `assertProviderEntityAuthority`. Portfolio assets are `PUBLIC_MEDIA`. | Reuse the authority concepts, not the public portfolio upload path or its publication semantics. |
| Existing authorization helper | `assertVybeProviderProfileAuthority` was introduced in the provider-principal authorization foundation. | Use it as the common authorization boundary for Organization-backed and Entity-backed Provider Profiles. |

## 2. Ownership model

Provider Profile is the canonical ownership scope for every newly created Verification Material and its inventory evidence ledger row.

### New records

- Set `providerProfileId` on the ledger row.
- Set `organizationId = NULL` on the ledger row.
- On the MediaAsset, preserve the existing explicit owner columns:
  - Organization-backed profile: `organizationId` set, `providerEntityId = NULL`.
  - Provider Entity-backed profile: `providerEntityId` set, `organizationId = NULL`.
- Do not add a generic polymorphic owner column to MediaAsset.
- The MediaAsset and ledger row must resolve to the same Provider Profile.
- A file may be attached to only one evidence record. Do not allow reuse between provider application evidence and inventory Verification Materials, or between inventory records.

### Historical records

- Existing ledger rows with `organizationId` remain Organization-owned and readable.
- Do not infer Provider Entity ownership from the uploader, current profile, matching name, or other indirect signals.
- Do not rewrite historical MediaAsset owner columns.
- Do not make the legacy Organization column non-null or drop it until every deployment target has been reconciled and the compatibility window is explicitly closed.

### Owner-shape invariant

A Provider Profile must resolve to exactly one owner branch: Organization or Provider Entity. Reject missing, dual, or otherwise invalid owner shapes as data-integrity conflicts. Never fall back from an invalid Entity scope to an Organization scope.

## 3. Authorization policy

All checks must execute in the persistence transaction that creates or changes the MediaAsset or ledger record. HTTP middleware validation alone is insufficient.

| Provider Profile owner | Required authority | Entity status policy |
|---|---|---|
| Organization | Existing active Organization OWNER or ADMIN authority | Existing Organization status rules remain in force. |
| Individual Provider Entity | Authenticated individual owner | DRAFT, SUBMITTED, ACTIVE allowed. |
| Business Provider Entity | Authenticated authorized business representative | DRAFT, SUBMITTED, ACTIVE allowed. |
| Suspended or closed Entity | Deny | SUSPENDED and CLOSED denied. |
| Service principal | Deny | No service-principal bypass. |
| Unrelated user or implicit staff/team member | Deny | No inferred access. |

Additional requirements:

1. Require an active, verified user account wherever the existing media upload policy requires it.
2. Resolve the Provider Profile from the supplied profile ID, then authorize the authenticated principal against that profile using `assertVybeProviderProfileAuthority`.
3. Re-check authority when creating the pending asset, marking a scan clean/infected, activating the asset, and attaching it to a ledger row. A principal can lose authority during the upload window.
4. Bind every mutation to the asset ID, owner scope, uploader ID, purpose, access scope, and expected lifecycle state. Do not update by asset ID alone.
5. Do not permit an Entity-owned asset to be attached to an Organization-owned ledger row, or vice versa.
6. Preserve audit events for upload, scan outcome, activation, rejection, attachment, and supersession. Include the resolved owner kind and owner ID, but never file bytes, signed delivery URLs, or secrets.

## 4. Upload pipeline and route compatibility

### Canonical route

Introduce:

`POST /media/verification-materials/upload`

The request identifies `providerProfileId` and contains exactly one file. The authenticated principal is taken from `req.auth`; no client-supplied user ID or owner type is trusted.

Keep `POST /media/private-evidence/upload` temporarily as a compatibility alias only if repository-wide client and integration-test searches show it is still used. Both routes must call the same controller/service and enforce identical authorization, rate limiting, file policy, and audit behavior. The legacy route must not preserve a weaker Organization-only path or bypass the new checks. Remove it only in a later change after clients are migrated and usage is verified.

### Pipeline order

1. Authenticate request and require an authenticated user.
2. Apply the existing database-backed upload rate limit.
3. Parse exactly one in-memory file under the existing 10 MiB and multipart limits.
4. Validate `providerProfileId` as a UUID; reject unknown or extra ownership fields.
5. Resolve the Provider Profile and authorize the principal.
6. Create a pending MediaAsset with explicit owner columns, private access scope, the correct internal purpose, PENDING scan state, and an expiring pending-upload state.
7. Detect the actual file signature and enforce the PDF/JPEG/PNG allowlist and size limit.
8. Scan the buffer with ClamAV. A scan failure or infected result must never proceed to storage activation.
9. Upload to Cloudinary using authenticated delivery and a deterministic owner-scoped folder. Do not make the asset public.
10. Fetch the remote asset and verify public ID, resource type, authenticated delivery type, asset ID, actual format, and byte count against the detected content and policy.
11. Activate the pending asset only if the same owner authority still holds and the pending state is unchanged.
12. On any failure after pending creation, attempt remote Cloudinary destruction and mark the pending asset rejected/infected as appropriate. Cleanup failure must be observable and retryable; it must not turn the request into success.
13. Return metadata only. Never return a public URL or expose a Cloudinary delivery URL to the client.

Keep the existing private streaming/download behavior: authenticated access, short-lived signed retrieval, redirect rejection, bounded timeout, private/no-store response headers, safe content type, attachment disposition, and no public delivery URL. The download authorization must be audited separately to ensure it resolves the same owner scope and does not assume Organization ownership.

## 5. Evidence ledger and resource binding

Change `createVybeInventoryEvidence` to accept a resolved Provider Profile scope rather than requiring only `organizationId`. Keep historical Organization-row read paths explicit and separate from the new-write path.

Before attaching a new asset, validate all of the following in the same transaction:

- The Provider Profile exists and has a valid single owner.
- The authenticated actor is authorized for that profile.
- The asset's explicit owner columns resolve to that exact profile.
- The asset is active, scanned clean, uploaded, private, has the expected internal purpose, and uses an allowed resource type and format.
- The uploader is still authorized for the profile.
- The asset has not already been attached to provider-application evidence, inventory evidence, or another evidence record.
- The resource identified by `resourceType` and `resourceId` exists and resolves through its owning inventory graph to the same Provider Profile.
- The resource is not owned by another profile, even if individual foreign keys happen to resolve.

### Resource graph rule

Do not trust the client-supplied resource ID or a direct foreign-key existence check. Implement a server-side resolver for every supported `VybeInventoryEvidenceResourceType`. Each resolver must follow the actual schema/service ownership graph to the Provider Profile and return a single canonical profile ID. Reject unsupported types, missing resources, ambiguous ownership, and mismatched profile IDs.

The existing reconciliation SQL's resource mapping is the authoritative inventory list for the initial resolver. It includes inventory allocations, stock movements, accommodation room categories/allocations/adjustments, and time-slot occurrences/groups/resources/group members. Before coding, compare that mapping with the generated Prisma enum and current service call sites; add an explicit resolver and tests for every enum member. Do not silently accept an unhandled enum value.

### Supersession

Within the same transaction:

1. Validate the new asset and resource ownership first.
2. Supersede only ACTIVE evidence rows matching the same Provider Profile, resource type, resource ID, and evidence purpose.
3. Create the new ACTIVE row with the same Provider Profile and resource tuple.
4. Preserve all historical Organization-scoped rows and their statuses.
5. Ensure concurrent replacements cannot leave multiple ACTIVE rows for the same profile/resource/purpose. Use an appropriate database uniqueness strategy or transaction/locking strategy, selected after examining the deployed schema and migration compatibility.

Do not supersede evidence for another Provider Profile merely because resource IDs or purpose values match.

## 6. Schema migration sequence — blocked pending reconciliation

The eventual schema change is expected to:

- Add nullable `providerProfileId` to `VybeInventoryEvidence` with a foreign key and appropriate index.
- Make legacy `organizationId` nullable while retaining its Organization relation and index as required for historical rows.
- Add an owner-shape constraint requiring exactly one of `organizationId` or `providerProfileId` for ledger rows.
- Add a Provider Profile relation and reverse relation.
- Preserve all existing Organization rows without rewriting them.
- Add a uniqueness/concurrency safeguard for one ACTIVE evidence record per Provider Profile/resource/purpose, while accounting for historical Organization rows and existing database constraints.
- Avoid a blanket NOT NULL conversion or automatic backfill.

The exact constraint and index definitions must be checked against the actual PostgreSQL schema, current Prisma migration history, and all target environments. Do not author or apply the migration until the post-reset baseline and cross-environment reconciliation outputs have been reviewed. Any anomalies (invalid owner shape, missing profile, resource/profile mismatch, duplicate ACTIVE rows, asset owner mismatch, or unexpected migration history) stop the migration and require a separately approved repair plan.

## 7. Required test coverage

### Authorization and ownership

- Organization OWNER and ADMIN continue to upload and attach.
- Organization MEMBER is denied.
- Individual Entity owner succeeds for DRAFT, SUBMITTED, and ACTIVE.
- Authorized business representative succeeds for DRAFT, SUBMITTED, and ACTIVE.
- Unrelated user is denied.
- Suspended and CLOSED Entity are denied.
- Suspended Organization is denied.
- Service principal is denied.
- Invalid Provider Profile owner shape is rejected.
- A user losing authority between pending creation and activation cannot activate the asset.

### File and storage security

- Valid PDF, JPEG, PNG succeed.
- MIME/signature mismatch, unsupported format, corrupt file, and over-limit file fail.
- ClamAV infected result rejects the upload and triggers remote cleanup.
- ClamAV unavailable/failure never activates the asset.
- Cloudinary wrong delivery type, mismatched public ID/resource type/format, missing asset ID, or invalid byte count rejects the upload.
- No public URL is returned or stored for Verification Materials.
- Failed upload marks the pending asset rejected and attempts Cloudinary destruction.
- Download remains authenticated, private, non-cacheable, and owner-authorized.

### Ledger integrity

- Organization-backed legacy write/read behavior remains compatible during rollout.
- Entity-backed asset attaches only to an Entity-owned resource under the same profile.
- Cross-profile asset/resource combinations fail.
- Organization/Entity cross-owner combinations fail.
- Provider-application assets cannot be reused as inventory Verification Materials.
- A previously attached asset cannot be reused.
- Supersession affects only the same profile/resource/purpose.
- Concurrent replacement leaves exactly one ACTIVE row.
- Historical Organization rows and legacy statuses remain unchanged.
- Every resource enum member has positive and negative resolver tests, including missing resource and mismatched provider profile.

### Route and terminology

- Canonical route works.
- Compatibility alias, if retained, reaches the identical pipeline and authorization.
- Unknown or conflicting owner fields are rejected.
- API schemas, error messages, provider help text, and new UI strings use **Verification Materials**.
- Internal persisted identifiers are changed only through a separately planned compatibility migration.

## 8. Implementation PR sequence after reconciliation

1. **B2.1b — Schema compatibility:** Prisma schema and additive migration only; no backfill or ownership reassignment.
2. **B2.1c — Shared upload authorization:** owner-scope resolver, canonical route, pending asset creation, scan, Cloudinary activation, cleanup, private download authorization.
3. **B2.1d — Ledger ownership:** Provider Profile-aware attachment validation, exhaustive resource resolver, scoped supersession and concurrency protection.
4. **B2.1e — Compatibility and terminology:** client migration, temporary route alias decision, API/UI wording audit, removal only after usage evidence.
5. Run the repository's authoritative GitHub Actions format and verify jobs on the exact final PR head. A previous green run does not validate a later commit.

## 9. Explicit exclusions

This work does not enable quantity inventory pool/allocation mutations, stock movements, commercial versioning, accommodation management writes, bookings, Organizer–Provider engagements, subscriptions, billing, staffing, production backfills, or ownership reassignment. Those remain separate stages with their own audits and approvals.

## 10. Exit criteria

B2.1 is ready to move from specification to implementation only when:

- The post-reset baseline SQL has been run read-only against the reset database.
- The full reconciliation SQL has been run read-only against every other target environment.
- Outputs have been reviewed and anomalies resolved through an approved plan.
- Resource enum coverage and resolver paths have been reconciled against the live Prisma schema and service call sites.
- The migration is additive, backward-compatible, and independently reviewed.
- Exact-head GitHub Actions format and verify jobs pass for the implementation PR.
