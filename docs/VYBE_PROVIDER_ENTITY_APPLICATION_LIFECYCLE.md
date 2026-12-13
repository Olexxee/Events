# Vybe Provider Entity — Application Lifecycle

## Purpose

This document defines the Provider Entity onboarding boundary separately from the legacy Organization-owned provider application workflow. Provider Entities are controlled by an individual owner or one business representative. Organizer Organization membership does not grant Provider Entity access.

## Existing domain contracts

- `VybeProviderEntity` is the accountable provider identity and has the states `DRAFT`, `SUBMITTED`, `ACTIVE`, `SUSPENDED`, and `CLOSED`.
- `VybeProviderApplication` is category-specific and already owns the review states `SUBMITTED`, `UNDER_REVIEW`, `NEEDS_INFORMATION`, `APPROVED`, `REJECTED`, and `WITHDRAWN`.
- `VybeProviderApproval` is the category-level permission grant and has its own active/suspended/revoked/expired lifecycle.
- `VybeProviderProfile` is the operational profile root. It may be owned by either an Organization or a Provider Entity.
- These are different aggregates. Do not merge their status machines.

## Lifecycle contract

1. A user creates a Provider Entity draft. The authenticated User becomes the individual owner or the business representative; the client cannot nominate another user.
2. The accountable User can retrieve their own entity and edit it only while the entity is `DRAFT`.
3. Updates use the entity `version` as an optimistic concurrency token. A stale update returns a conflict rather than silently overwriting a newer edit.
4. A Provider Entity draft contains only provider identity fields. Category/service information, locations, and category-specific evidence belong to category applications, not the entity identity.
5. Category application submission is a separate operation. It creates one `VybeProviderApplication` per selected category, all linked to the same `providerEntityId`. It must not create or require an Organizer Organization.
6. Entity state moves from `DRAFT` to `SUBMITTED` when its first category application is submitted. The first approved category moves it to `ACTIVE`. A rejected category does not close the entity or erase other category applications.
7. `NEEDS_INFORMATION` is an application state, not an entity state. Any permitted applicant response must be scoped to that application and must not reopen entity identity edits.
8. `SUSPENDED` and `CLOSED` are entity-wide restrictions. Category approval suspension/revocation remains category-scoped.
9. The review queue is platform-operated. Reviewers must not be required to belong to an Organizer Organization for Provider Entity applications. Applicant self-review remains forbidden.
10. Existing Organization-owned applications continue using their existing Organization authority and reviewer rules. No cross-domain permission inheritance.

## Evidence and media

- Public portfolio/showcase media is distinct from private verification evidence.
- Private evidence must be attached to the relevant application and Provider Entity-owned media scope. It must not be reused as public Showcase media.
- Evidence requirements must be justified by the category, activity, and jurisdiction. Personal government identity documents are not a default requirement.
- The initial entity draft does not require government ID, residential address, date of birth, biometrics, or personal financial data.
- Business registration identifier is optional at draft creation; any later requirement must be justified by category and jurisdiction.

## Implementation sequence

1. Provider Entity draft create/read/update, with owner-only access and optimistic concurrency.
2. Provider Entity category application submission, including category-specific locations and evidence, duplicate/open-application protection, entity status transition, audit log, and outbox.
3. Provider Entity application review, evidence decisions, and approval creation under the platform review permission, without Organization reviewer membership.
4. Provider Entity profile/approval integration with catalogue, inventory, bookings, media, and Showcase.
5. Frontend contract and onboarding flow.

## Explicit non-goals

- No Organizer Organization creation or membership.
- No provider staffing, delegated access, joint ownership, or additional representatives.
- No subscription/payment entitlements in the application lifecycle.
- No production migration, data backfill, or deployment in this implementation slice.
