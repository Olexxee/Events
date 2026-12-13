# Vybe Provider Application Ownership Migration — Code Audit and Contract Gate

**Status:** Audit complete; implementation contract proposed. No runtime behavior or database schema changed by this document.
**Audited baseline:** `main` at `99b63275c213e1e56052211f42ab39c14c6dd022`.
**Parent decisions:** `PLATFORM_IDENTITY_AND_DOMAIN_OWNERSHIP_ARCHITECTURE.md`, `VYBE_PROVIDER_ENTITY_OWNERSHIP_TRANSITION_DESIGN.md`, and `PLATFORM_RELEVANT_PROVIDER_VERIFICATION_POLICY.md`.

## 1. Executive finding

The Provider Entity schema foundation is merged and CI-green, but the provider application lifecycle remains Organization-rooted. The new entity is not yet usable as an independent applicant or authorization principal.

This is not solved by adding an optional `organizationId` to a request or by making the existing database column nullable. Every owner-sensitive operation must select and enforce exactly one ownership path. The legacy Organization path must continue to work until an explicit retirement gate is met.

**Target:** one human `User` login; independent Provider Entity ownership; no Organizer Organization requirement for a provider applicant; no inheritance of Organizer permissions.

## 2. Topology of the existing lifecycle

### Current runtime dependency graph

```text
Authenticated User
  |
  +-- POST /vybe/provider-applications
  |     |
  |     +-- body.organizationId (required)
  |     +-- assertActiveVerifiedAccount(User)
  |     +-- assertOrganizationAuthority(OWNER | ADMIN)
  |     +-- assertPrivateEvidenceAssets(organizationId, assets)
  |     +-- duplicate checks by organizationId + category
  |     +-- VybeProviderApplication(organizationId, applicantUserId)
  |             |
  |             +-- ApplicationLocation
  |             +-- VybeProviderEvidence -> MediaAsset
  |             +-- VybeProviderReview
  |             +-- VybeProviderApproval
  |
  +-- PATCH /vybe/provider-applications/:id/review
  |     |
  |     +-- platform:vybe:providers:review route permission
  |     +-- reject applicant self-review
  |     +-- assertIndependentOrganizationReviewer(organizationId, reviewer)
  |     +-- on approval: upsert VybeProviderProfile by organizationId
  |     +-- create category approval against profile
  |
  +-- POST /vybe/provider-applications/:id/evidence
  |     +-- applicantUserId match
  |     +-- assertOrganizationAuthority(OWNER | ADMIN)
  |     +-- assertPrivateEvidenceAssets(organizationId, assets)
  |
  +-- applicant evidence download
  |     +-- application + organizationId + Organization authority
  |
  +-- provider reads / offerings / inventory / bookings
        +-- profile -> organizationId authorization
```

### Audited code paths

| Concern                     | Current implementation                                                                      | Required change                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Submission contract         | `vybe-provider.validators.ts` requires `organizationId` for single and grouped applications | Discriminated owner context; support Provider Entity independently                                              |
| Request handling            | `vybe-provider.controller.ts` forwards `organizationId`                                     | Resolve owner context from authenticated User and typed entity                                                  |
| Service layer               | `vybe-provider.service.ts` passes Organization-scoped inputs through                        | Expose owner-neutral contracts; no authorization in controller                                                  |
| Submission DB workflow      | `vybe-provider.db.ts::submitProviderApplications` checks Organization OWNER/ADMIN           | Check exact legacy Organization authority OR Provider Entity controller                                         |
| Duplicate detection         | Existing open application query scopes by Organization + category                           | Scope by the selected ownership root + category; enforce concurrency in DB                                      |
| Profile creation            | Approval upserts profile by unique `organizationId`                                         | Resolve/create profile by Provider Entity for new path; retain Organization path for legacy                     |
| Reviewer conflict           | `assertIndependentOrganizationReviewer` rejects current and historical Organization members | Conflict check against the Provider Entity controller/applicant relationship; retain platform review permission |
| Additional evidence         | Organization authority and Organization-owned private media required                        | Current Provider Entity controller + Provider Entity-owned private assets                                       |
| Applicant evidence download | Organization ID is required and checked                                                     | Resolve application owner from DB; do not trust caller-supplied owner ID                                        |
| Provider reads              | Organization-scoped profile reads                                                           | Provider Entity authorization, migrated in a separate operational cutover                                       |
| Media ownership             | `MediaAsset.organizationId` is required                                                     | Add typed Provider Entity ownership without weakening legacy Organization ownership                             |
| Showcase                    | Attachments currently support Event, Offering and Organization                              | Separate Provider Showcase attachment and explicit publication consent; not part of private evidence            |

Relevant files inspected:

- `src/modules/vybe-provider/vybe-provider.validators.ts`
- `src/modules/vybe-provider/vybe-provider.controller.ts`
- `src/modules/vybe-provider/vybe-provider.service.ts`
- `src/modules/vybe-provider/vybe-provider.db.ts`
- `src/modules/organizations/organizations.contracts.ts`
- `src/modules/media/media.db.ts`
- `src/modules/media/media-attachments.db.ts`
- `src/modules/vybe-provider/vybe-provider.routes.ts`
- `prisma/schema.prisma`

## 3. Important authorization findings

### 3.1 Reviewer authorization is two-layered today

The review route requires `platform:vybe:providers:review`. The database workflow then invokes `assertIndependentOrganizationReviewer`, which rejects any current or historical Organization membership.

For Provider Entity applications:

- Keep platform review permission mandatory.
- Keep self-review rejection mandatory.
- Replace Organization-membership conflict with a Provider Entity conflict rule.
- A reviewer who is the individual owner or designated business representative must not review that entity's application.
- Do not infer reviewer permission from an Organizer role or Provider role.
- Record reviewer User ID, decision, reason and timestamp immutably.

Do not silently remove the conflict check when removing the Organization dependency.

### 3.2 Applicant identity is not ownership proof

`applicantUserId` is an actor/audit field. It must not by itself grant control of the application after submission. On every applicant action, resolve the Provider Entity and verify that the authenticated User is its current accountable controller.

For a business-owned entity, only the designated representative is the Phase 1 controller. A person who is an Organization OWNER/ADMIN, billing payer, uploader, or social-link account holder does not gain Provider Entity authority through that relationship.

### 3.3 Private evidence cannot be weakened to make independent upload work

Current `assertPrivateEvidenceAssets` verifies Organization ownership, active uploader membership, private access scope, clean scan state, supported resource type/format, active User and single-use attachment.

The Provider Entity equivalent must preserve all applicable controls:

- asset is scoped to the exact Provider Entity;
- uploader is its current accountable controller at upload/attachment time;
- owner User is active;
- asset is active, uploaded, private and clean;
- accepted resource type/format;
- evidence asset is not already attached or reused;
- reviewer download is platform-permission-gated, rate-limited and audited;
- applicant download resolves ownership from the application row, not a caller-supplied Organization or Provider Entity ID.

Legacy Organization-owned evidence remains Organization-scoped. Never accept an Organization-owned asset as Provider Entity evidence merely because the same User controls both.

## 4. Target ownership contract

### 4.1 Application owner is a typed, mutually exclusive choice

During the compatibility period, preserve two paths:

1. **Legacy Organization application:** `organizationId` present; `providerEntityId` absent.
2. **Independent Provider Entity application:** `providerEntityId` present; `organizationId` absent.

A database CHECK constraint must enforce exactly one owner path. Both-null and both-present rows are invalid. Do not use a generic `ownerType + ownerId` polymorphic pair.

Keep `applicantUserId` as the human submitter and immutable historical actor. Application locations, evidence, review records and grouped-category records remain attached to the application.

### 4.2 Profile ownership

During expansion, `VybeProviderProfile` must support exactly one root:

- legacy Organization; OR
- Provider Entity.

The existing unique `organizationId` and unique `providerEntityId` relationships must not permit a profile to have both roots or neither root. Existing Organization profiles must remain valid. New independent Provider profiles must not create or require an Organizer Organization.

The existing operational foreign keys to `providerProfileId` should remain stable in this phase. Provider Entity authorization resolves through profile -> Provider Entity. Avoid duplicating Provider Entity IDs across every inventory and booking table.

### 4.3 Media ownership

Extend `MediaAsset` with a nullable Provider Entity owner reference and make its ownership scope exactly-one-of Organization or Provider Entity. Preserve uploader `ownerUserId` as actor/provenance, not as the sole domain owner.

Private application evidence and public Provider Showcase media are distinct asset purposes/access classes. Provider Showcase requires a separate attachment target and consent model; do not make private evidence public or treat upload as publication.

### 4.4 Provider-to-Organization engagement

A Provider Entity serving an Organizer Organization requires an explicit engagement/acceptance relationship. Neither a Provider Entity nor an Organization may gain the other's permissions through an engagement. This relationship is not required merely to apply for Provider approval.

## 5. Recommended migration topology

Use expand -> dual-read/write -> verify -> cutover -> contract. Do not combine all stages into one migration or PR.

### Phase A — Additive schema contract

- Add nullable `providerEntityId` to `VybeProviderApplication`.
- Make legacy `organizationId` nullable only in the same migration that adds a database XOR CHECK.
- Add ownership-aware indexes for Provider Entity + category + status + submittedAt.
- Change `VybeProviderProfile.organizationId` to nullable and add a CHECK requiring exactly one of Organization or Provider Entity.
- Add Provider Entity ownership to `MediaAsset`, with an XOR CHECK.
- Add required FKs and indexes; retain all legacy FKs and rows.
- Add tests for both valid paths and rejection of both-null/both-present shapes.
- No backfill is assumed. Any existing Organization-owned rows remain on the legacy path.

### Phase B — Shared authorization contracts

Introduce explicit reusable contracts:

- resolve current Provider Entity controller from authenticated User;
- assert Provider Entity controller authority;
- assert reviewer is not the entity controller;
- assert Provider Entity-owned private evidence assets;
- resolve application owner from database for applicant actions and downloads.

All helpers must accept a transaction client where called inside transactions. Do not put owner IDs in trusted authorization decisions unless they are resolved from persisted relationships.

### Phase C — Independent Provider Entity registration and application

- Create a Provider Entity in DRAFT with typed individual/business ownership.
- For individual ownership, authenticated User must match `individualOwnerUserId`.
- For business ownership, authenticated User must match `representativeUserId`; legal name and jurisdiction remain required by the existing schema contract.
- Create/link the one-to-one Provider Profile according to the agreed lifecycle.
- Submit one grouped application for 1–3 distinct categories, preserving independent category review.
- Store service descriptions, supply-authority attestation, locations and optional evidence.
- Do not require an Organizer Organization or Organization membership.
- Keep public discovery and bookable offerings disabled until provider/category approval and operational readiness are satisfied.

### Phase D — Review, evidence and approval

- Platform reviewers continue using the existing platform permission.
- Reviewer conflict checks use Provider Entity controller identity.
- Approval creates/loads profile by Provider Entity for the new path and by Organization for legacy.
- Category approval remains linked to the operational profile.
- Preserve review history, evidence decisions, expiry, suspension/revocation, audit logs and outbox events.
- Audit/outbox metadata records the correct ownership root and human actor; do not write misleading Organization IDs for independent providers.

### Phase E — Applicant and provider reads

- `mine` lists only applications for which the authenticated User is applicant or current accountable controller, with the exact visibility rule defined in the API contract.
- Applicant evidence downloads derive ownership from the application row.
- Provider reads/writes move to Provider Entity authorization in a separate PR family, retaining `providerProfileId` operational relationships.
- Existing Organization routes remain compatibility-only and cannot authorize Provider Entity-owned profiles.

### Phase F — Contract and retirement

Only after data reconciliation, route migration, frontend migration and telemetry prove no legacy dependencies:

- remove deprecated Organization ownership from Provider Profile, Application and MediaAsset;
- remove Organization-scoped provider endpoints;
- remove obsolete Organization-specific reviewer and evidence helpers;
- retain Organization-provider engagement as a distinct relationship.

No destructive contract migration is authorized by this audit.

## 6. Lifecycle policy gates

The current Provider Entity status enum is `DRAFT | SUBMITTED | ACTIVE | SUSPENDED | CLOSED`; the application enum separately includes `SUBMITTED | UNDER_REVIEW | NEEDS_INFORMATION | APPROVED | REJECTED | WITHDRAWN`.

Recommended invariants:

- Application rejection does not automatically close or delete the Provider Entity.
- A rejected application remains immutable history; a resubmission is a new application, not a rewrite of the rejected record.
- `NEEDS_INFORMATION` permits evidence/answer submission by the current controller only.
- Provider Entity `ACTIVE` requires provider identity approval; category approval remains independent.
- Entity suspension blocks provider operations and new customer commitments according to a separately specified policy; it does not erase existing bookings or audit history.
- Entity closure is an explicit, audited transition, not a side effect of rejection.
- Representative change is a controlled transition with evidence/review and a clear effective timestamp; old representative loses authority after the transition.
- Appeal is a separate review record/process, not a direct mutation of a rejected decision.

Before implementation, define exact resubmission eligibility/cooldown, appeal window, representative-change evidence and existing-booking handling on suspension/closure.

## 7. Data and rollout safeguards

- Recheck production, staging and development row counts before every migration; the earlier production reset is not a guarantee that tables remain empty.
- Do not assume the historical reset means there is no current user, application, media or booking data.
- Never backfill a legacy Organization application to a Provider Entity by guessing that its applicant owns or represents the Organization.
- Any legacy mapping requires verified ownership evidence and an explicit migration report; otherwise keep the row on the Organization path.
- Preserve `_prisma_migrations`, audit records, review history, bookings, stock, inventory and media objects.
- No production migration, deployment, data rewrite or Cloudinary deletion is included in this phase.

## 8. Regression and acceptance matrix

| Scenario                                                                | Expected result                               |
| ----------------------------------------------------------------------- | --------------------------------------------- |
| Individual User creates Provider Entity                                 | Allowed without Organization                  |
| Different User attempts to create/control that individual entity        | Forbidden                                     |
| Business representative creates business Provider Entity                | Allowed without Organization                  |
| Non-representative attempts business application                        | Forbidden                                     |
| Same User owns one individual entity and represents multiple businesses | Allowed, subject to entity review             |
| Second non-closed individual entity for same User                       | Rejected by DB constraint                     |
| Same Provider Entity submits same category while open                   | Rejected, including concurrent requests       |
| Grouped application requests 1–3 distinct categories                    | Allowed; independent review preserved         |
| Applicant has no Organizer Organization                                 | Provider Entity application still succeeds    |
| Organization owner tries to control unrelated Provider Entity           | Forbidden                                     |
| Applicant attempts self-review                                          | Forbidden                                     |
| Provider Entity controller attempts review                              | Forbidden                                     |
| Platform reviewer without review permission                             | Forbidden                                     |
| Reviewer has unrelated Organizer membership                             | Not automatically conflicted                  |
| Evidence from another Provider Entity                                   | Rejected                                      |
| Evidence from an Organization asset                                     | Rejected for Provider Entity application      |
| Unscanned/infected/public/wrong-purpose evidence                        | Rejected                                      |
| Evidence re-used across applications                                    | Rejected                                      |
| Applicant downloads another entity's evidence                           | Forbidden                                     |
| Existing Organization application/profile                               | Continues to work during compatibility period |
| New Provider approval                                                   | Creates/uses Provider Entity-rooted profile   |
| Rejected application resubmission                                       | New application; old review history preserved |
| Entity suspension/closure                                               | Explicit transition; no history deletion      |

## 9. PR sequencing and exit criteria

1. **This audit/contract PR:** document findings and update work queue. No schema/runtime changes.
2. **Schema expansion PR:** add XOR owner paths for Application, Profile and MediaAsset, plus DB integration tests.
3. **Provider Entity controller/auth PR:** entity creation and authorization helpers with isolated tests.
4. **Application submission PR:** independent grouped application path while preserving legacy Organization submission.
5. **Review/evidence PR:** platform review, conflict rules, evidence upload/download, approval and audit/outbox.
6. **Read/API compatibility PR:** applicant reads and provider reads, then frontend contract.
7. **Legacy retirement PR:** only after explicit migration report and telemetry.

The application migration is complete only when an individual or business can submit and manage a Vybe application without creating an Organizer Organization, while legacy Organization applications remain correct and no cross-entity evidence, reviewer, profile or media access is possible.
