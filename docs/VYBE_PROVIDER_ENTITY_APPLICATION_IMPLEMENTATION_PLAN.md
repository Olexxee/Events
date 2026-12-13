# Vybe Provider Entity — Category Application Implementation Plan

## Scope

Extend the existing category-specific Vybe application workflow to support Provider Entity ownership without changing the legacy Organization-owned path.

This is an end-to-end ownership-boundary change. Do not ship a Provider Entity submission endpoint until its evidence upload, applicant reads, review, approval, and download paths are compatible.

## Verified current-state gaps

1. `VybeProviderApplication` supports exactly one owner through a database check: either `organizationId` or `providerEntityId`.
2. The existing submission service is Organization-only. It requires Organization membership and validates evidence against Organization-owned media.
3. The existing private-evidence upload pipeline accepts only `organizationId`; media database creation and activation require Organization authority.
4. Evidence attachment and additional-evidence flows call `requireOrganizationScope` and `assertOrganizationAuthority`.
5. Review and approval paths call `requireOrganizationScope` and the independent Organization reviewer check. Those paths cannot process Provider Entity applications.
6. Applicant evidence download is Organization-scoped. Reviewer download is platform-permission scoped, but its query and audit path must be checked for nullable Organization ownership.
7. Provider Entity and Provider Profile schema relations already exist. The application table has an entity/category/status index, but the current schema does not provide the required partial unique constraint for one open application per entity/category.
8. Existing Organization-owned applications must remain unchanged in authorization semantics.

## Required contract

### Submission

- Route: `POST /vybe/provider-entities/:providerEntityId/applications`.
- Resolve authority from the authenticated User against the Provider Entity record. Never accept applicant, owner, representative, or organization identity from the body.
- Require an active, verified account.
- Permit submission only while the entity is in an allowed pre-approval state; suspended and closed entities are rejected.
- Keep one `VybeProviderApplication` per category. Preserve the existing category enum, terms version, supply-authority attestation, location rules, and audit/outbox conventions.
- Enforce duplicate/open-application protection per Provider Entity and category in both transaction logic and a database partial unique index.
- Reject categories already approved, suspended, or revoked for the same Provider Entity profile.
- Create all selected category applications atomically as one group.
- Transition the entity from `DRAFT` to `SUBMITTED` atomically with the first successful category submission. Do not downgrade an `ACTIVE` entity when applying for another category.

### Private evidence

- Add Provider Entity-scoped upload support to the existing private-evidence pipeline; do not create a separate storage policy.
- Store `providerEntityId` on `MediaAsset`, with `organizationId = null`, and retain `PRIVATE_EVIDENCE`, `VYBE_PROVIDER_EVIDENCE`, malware scanning, authenticated Cloudinary storage, metadata verification, expiry, and no-store delivery.
- Authorize upload, activation, and attachment against the current accountable Provider Entity controller. A matching `ownerUserId` alone is insufficient.
- Evidence assets must belong to the same Provider Entity as the application, be uploaded by its accountable controller, be active, clean, private, and not already attached.
- Prevent reuse across provider evidence and inventory evidence records.
- Keep public Showcase assets and private verification evidence completely separate.

### Applicant reads and follow-up evidence

- Add Provider Entity-scoped application reads; verify entity authority on every request.
- Additional evidence is allowed only when the application is `NEEDS_INFORMATION`, and only the accountable controller may submit it.
- Preserve existing evidence supersession and application resubmission semantics.
- Download authorization must verify application ID, evidence ID, Provider Entity ID, and current entity controller. Never expose Cloudinary URLs.

### Review and approval

- Retain the existing platform permission `platform:vybe:providers:review`.
- Keep applicant self-review forbidden. For Provider Entity applications, also reject the accountable controller as reviewer.
- Apply the independent Organization reviewer rule only to Organization-owned applications. Do not invent an Organization membership requirement for Provider Entity applications.
- On approval, upsert the Provider Profile by `providerEntityId`, create the category approval, and transition the entity from `SUBMITTED` to `ACTIVE` without changing an already active entity.
- Category suspension/revocation remains category-scoped. Entity suspension/closure remains entity-wide.
- Audit and outbox payloads must identify the correct owner type and ID. Do not force a nullable `organizationId` through `requireOrganizationScope`.
- Inspect outbox consumers before changing payload shapes; preserve backward compatibility for Organization events.

## Implementation sequence

1. Extend private-evidence media upload, activation, validation, and download for Provider Entity ownership.
2. Add Provider Entity category submission, duplicate protection, entity transition, audit, and outbox.
3. Add Provider Entity applicant reads and additional-evidence submission.
4. Extend platform review and approval creation to support Provider Entity ownership.
5. Add PostgreSQL integration tests for cross-entity isolation, wrong-controller access, duplicate applications, evidence reuse, malware/scan state, reviewer conflicts, approval creation, and legacy Organization regression.
6. Run the repository's actual `main` formatter and complete CI before merge.

## Non-goals

- No personal government-ID KYC by default.
- No Showcase publication or marketing consent in this slice.
- No Organizer Organization creation, membership, staffing, or delegated access.
- No subscription or payment changes.
- No production migration execution, data backfill, or deployment without explicit authorization.
