# Vybe Provider Entity Ownership Transition Design

**Status:** Proposed implementation architecture; design-only.  
**Baseline:** Backend `main` and the identity/domain decisions on this branch, inspected 2026-12-12.  
**Parent decisions:** [Platform Identity and Domain Ownership Architecture](PLATFORM_IDENTITY_AND_DOMAIN_OWNERSHIP_ARCHITECTURE.md), [Vybe Account and Provider Ownership Migration Design](VYBE_ACCOUNT_AND_PROVIDER_OWNERSHIP_MIGRATION_DESIGN.md), and [Category/Inventory/Booking Compatibility Audit](VYBE_CATEGORY_INVENTORY_BOOKING_COMPATIBILITY_AUDIT.md).  
**No implementation authorization:** This document does not change Prisma schema, APIs, migrations, production data, or runtime authorization.

## 1. Decision summary

The target owner of Vybe operations is an independent **Provider Entity**, not an Organizer Organization.

Retain the existing human `User` as the only authentication principal. A Provider Entity is an independently created domain entity whose accountable controller is either:

- The individual User who owns the provider; or
- One designated User representing a business-owned provider.

A Provider Entity is not an Organizer Organization, and its representative is not an Organizer member by virtue of being a representative.

**Recommended technical strategy:** introduce `VybeProviderEntity` as the new ownership/authorization root and retain `VybeProviderProfile` as the existing operational/profile aggregate in a one-to-one relationship during the transition. Do not rename every `providerProfileId` foreign key in one high-risk migration. The profile becomes a child of the Provider Entity; its old `organizationId` is retired as an ownership key.

This minimizes destructive FK rewrites while moving authorization to the correct domain boundary. A later cleanup may rename profile/foreign-key concepts only if the resulting API and schema are materially clearer.

## 2. Current implementation baseline

### 2.1 Human identity and Organizer

- `User` is already the authentication principal and owns credentials, sessions, identity action tokens and personal profile.
- `Organization` is created by a User and has `OrganizationMembership` records.
- Organization authorization currently supports OWNER, ADMIN and MEMBER, which is broader than the approved Phase 1 single-accountable-organizer rule.
- The new provider authorization must not reuse `assertOrganizationAuthority` or infer provider permissions from membership.

### 2.2 Provider root and application

Current schema:

- `VybeProviderProfile.organizationId` is required and unique.
- `VybeProviderApplication.organizationId` is required.
- Provider application submission requires OWNER/ADMIN Organization authority.
- Approval records point to `VybeProviderProfile`.
- Offerings, fulfilment locations, resource groups/resources, accommodation property/room categories and bookings point to `providerProfileId`.
- Provider reads and writes commonly resolve profile ownership by joining to `providerProfile.organizationId`.

Current API examples use `/organizations/:organizationId/vybe/...`. This is not a valid long-term provider API boundary.

### 2.3 Existing ownership references

| Record family                                                               | Current provider ownership path                           | Transition target                                                                                                 |
| --------------------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Provider profile                                                            | `organizationId` unique FK                                | `providerEntityId` unique FK; remove Organization as owner                                                        |
| Provider applications                                                       | `organizationId` FK; applicant user                       | `providerEntityId` FK; applicant remains an audit/submitter actor                                                 |
| Application locations/evidence/reviews                                      | Application FK                                            | Remain application-owned; inherit Provider Entity through application                                             |
| Category approvals                                                          | `providerProfileId`                                       | Retain profile FK; resolve Provider Entity through profile                                                        |
| Offerings and versions                                                      | Offering → profile; version → offering                    | Retain operational FKs; authorization root is Provider Entity                                                     |
| Quantity pool, allocations and holds                                        | Pool/hold → offering                                      | Resolve through offering → profile → Provider Entity                                                              |
| Sellable variants, versions, stock, quotes and reservations                 | Variant/location → offering/profile                       | Resolve through offering/location → profile → Provider Entity                                                     |
| Time-slot occurrences, capacities, resources, groups, holds and occupancies | Occurrence → offering; resource/group → profile           | Resolve through offering/resource → profile → Provider Entity                                                     |
| Accommodation properties, room categories, allocations, nights and holds    | Property/category → profile; dependent FK chains          | Resolve through room category/property → profile → Provider Entity                                                |
| Bookings and booking history/cancellations                                  | Booking → profile and offering; status actors remain User | Provider ownership remains explicit through profile/entity; preserve customer and actor relations                 |
| Inventory evidence                                                          | Required `organizationId` plus generic resource type/id   | Add explicit Provider Entity scope; resolve resource belongs to entity; do not trust caller-supplied organization |
| Media assets                                                                | Required `organizationId`; uploader `ownerUserId`         | Add Provider Entity ownership as a distinct asset owner scope; uploader remains actor                             |
| Media attachments                                                           | Offering version, Organization or Event attachment        | Add Provider Showcase/provider attachment scope; retain offering-version attachment                               |
| Audit/outbox/stock movement actors                                          | Actor User and resource references                        | Preserve actor/provenance; resource authorization resolves to Provider Entity                                     |

The operational child tables generally do not need a duplicate Provider Entity foreign key if a strict, indexed FK path to the profile is available. Direct provider scope is required where the current model uses generic resource references without a relational path (notably inventory evidence), and may be added to high-volume records only when query and isolation requirements justify it.

## 3. Provider Entity data model

### 3.1 Ownership types

Use a typed ownership model, not an unconstrained `ownerType + ownerId` polymorphic pair.

Recommended first implementation shape:

**`VybeProviderEntity`**

- `id` UUID primary key.
- `ownershipType`: `INDIVIDUAL` or `BUSINESS`.
- `status`: explicit provider identity lifecycle (DRAFT, SUBMITTED, ACTIVE, SUSPENDED, CLOSED; rejection/resubmission/appeal transitions require a separate state-machine definition).
- `displayName` and public profile identity fields.
- For an individual-owned provider: `individualOwnerUserId` required.
- For a business-owned provider: business legal name and jurisdiction; registration identifier only where required by a verified legal/operational basis; `representativeUserId` required.
- `createdAt`, `updatedAt`, lifecycle timestamps and optimistic version.

Database CHECK constraint must enforce exactly one valid ownership shape:

- INDIVIDUAL: individual owner present; business fields and representative absent.
- BUSINESS: business legal name/jurisdiction and representative present; individual owner absent.

The business Provider Entity record represents the business-owned provider principal for Phase 1. Do not add a general-purpose Business registry table until another domain has a concrete need to share legal-entity identity. Do not collect government identity documents by default; the verification policy controls any justified evidence requirement.

### 3.2 Accountable control

Phase 1 has exactly one active accountable controller per Provider Entity:

- Individual-owned: the individual owner User.
- Business-owned: the designated representative User.

The owner/representative is not a staff role. No invitations, extra operators, delegated permissions, staff accounts or team management are introduced.

The schema should enforce this via typed owner/representative columns and database checks, rather than relying only on service code. If a later design uses a control table, it must enforce one active controller per Provider Entity and preserve immutable history of controller changes.

A User may be the accountable controller for more than one Provider Entity only if product policy explicitly permits it. **Approved cardinality (2026-12-12):** enforce at most one active individual-owned Provider Entity per User; permit a User to represent multiple distinct business-owned Provider Entities subject to business verification and duplicate-entity review. The same User may hold both capacities independently.

### 3.3 Provider profile

Retain `VybeProviderProfile` as the existing operational/profile record with:

- `providerEntityId` required and unique.
- Existing profile-owned relations (approvals, offerings, bookings, locations, resources, accommodation records).
- No new authorization decisions based on `organizationId`.

The existing `organizationId` becomes a deprecated legacy/provenance field during a bounded compatibility period. It must not authorize reads/writes and must not be required for new provider creation. Once all data and API clients are reconciled, remove the FK and column in a separate migration.

Do not keep `organizationId` as the silent fallback owner for new entities.

## 3.3A Approved ownership cardinality (2026-12-12)

The following Phase 1 cardinality is approved and is an implementation invariant:

- **Individual-owned Provider Entity:** at most one active individual-owned Provider Entity per User. A closed or otherwise non-active historical entity does not permit concurrent duplicate active individual ownership.
- **Business-owned Provider Entity:** one User may own or represent multiple distinct business-owned Provider Entities, subject to the platform's business verification and duplicate-entity review policy.
- **Locations, categories and offerings:** multiple locations, approved categories and offerings belong to the same Provider Entity; none of these creates another Provider Entity.
- **Dual capacity:** the same User may independently own an individual Provider Entity and represent one or more business Provider Entities.
- **Phase 1 control:** exactly one accountable controller per Provider Entity. No joint ownership, additional representatives, staff or delegated access.

Implementation consequences:

- Enforce the individual active-entity cardinality with a partial unique database index over `individual_owner_user_id` for active individual entities; do not apply this uniqueness rule to business representatives.
- Business entity uniqueness must not be inferred from representative User ID. Distinct business entities require separate review and, where available, jurisdiction-scoped registration identifiers; do not invent a global identifier requirement.
- Database CHECK constraints must enforce the mutually exclusive individual/business ownership shapes.
- Keep Organizer Organization membership and permissions entirely separate.

## 4. Application and approval lifecycle

### 4.1 Provider registration

A signed-in User starts a provider application without creating or joining an Organizer Organization.

Recommended sequence:

1. Create a Provider Entity in DRAFT with the correct individual/business ownership shape and accountable controller.
2. Create a Provider Profile linked one-to-one to the entity.
3. Submit one grouped application referencing the Provider Entity.
4. Store 1–3 requested categories under the existing independent category review model.
5. Capture the applicant User as the submitter and record the exact owner/representative authority at submission time.
6. Review provider identity/ownership independently from category-specific approval and operational readiness.

A draft Provider Entity is not publicly discoverable and cannot create/publish bookable offerings.

### 4.2 Application changes

- Replace application `organizationId` with `providerEntityId`.
- Keep `applicantUserId` as the human actor.
- Application locations, evidence, reviews and grouped-category relationships remain attached to the application.
- Evidence access must authorize the current accountable controller and authorized platform reviewer; do not authorize by Organization OWNER/ADMIN membership.
- Category approval remains linked to the Provider Profile or is migrated to Provider Entity only if a compelling query/domain reason exists. The approval must resolve to exactly one Provider Entity.
- Existing review/approval history is immutable; ownership changes must not rewrite the historical reviewer or applicant.

## 5. Provider-to-Organization service relationship

A Provider Entity may serve multiple Organizer Organizations. This is a commercial/service relationship, not ownership or membership.

Introduce a dedicated `VybeProviderEngagement` only when the product/API needs accepted relationship workflows. It should use real typed FKs:

- `providerEntityId` → Provider Entity.
- `organizationId` → Organization.
- Optional event scope only when the engagement is event-specific and the Event belongs to that Organization.
- Service/category scope, state, effective dates, initiated/accepted actor and immutable acceptance provenance.

Do not create a generic `entityType + entityId` relation. Do not grant Organizer users access to Provider inventory or workspace because an engagement exists. The engagement authorizes only the explicitly agreed service context.

For initial standalone provider registration and provider-wide offerings, no Organization or engagement is required.

## 6. Booking ownership and historical context

Current `VybeBooking` stores:

- `providerProfileId`, which identifies the operational provider.
- `providerOrganizationId`, populated from `offering.providerProfile.organizationId`.
- Customer User, offering/version, source hold and immutable offering/quote snapshots.

**Do not reinterpret `providerOrganizationId` as the customer Organizer or service-engagement Organization.** In current code it is derived from the provider's Organization owner. That is legacy provider-owner provenance.

Target booking model:

- Provider Entity ownership resolves through the Provider Profile and is the authoritative provider owner.
- Preserve a legacy provider-organization provenance field for historical bookings during transition; it must not grant access.
- Add a separate nullable `serviceOrganizationId` and optional `providerEngagementId` only when a booking is actually made in an Organizer/event service context.
- The service Organization/Event must be validated through the engagement and event ownership boundary.
- Standalone provider bookings have no Organizer Organization context.
- Preserve customer ownership, offering/version snapshot, source hold, price/terms snapshots, booking status history, cancellation and resource occupancy links.

Do not mass-update historical booking Organization IDs to a new Organizer relationship. They describe the old provider ownership path, not necessarily a customer-side engagement.

## 7. Media and evidence ownership

### 7.1 MediaAsset

Current `MediaAsset.organizationId` is required; `ownerUserId` identifies the uploader and is not equivalent to the asset owner.

Provider Showcase requires an independent Provider Entity owner. Extend the shared media contract with a typed Provider Entity ownership FK and explicit owner-scope rules. Do not use a free-form polymorphic owner ID.

For the first transition:

- Permit exactly one asset owner scope: Organization or Provider Entity (Brand can be added in its own schema decision).
- Keep `ownerUserId` as uploader/actor.
- Update upload authorization, storage path derivation, retrieval, moderation and deletion to use the asset's true owner scope.
- An asset upload by the representative does not make the User the asset owner.
- Do not expose draft or restricted assets through public Cloudinary URLs.

### 7.2 MediaAttachment and Showcase

Add an explicit Provider Entity attachment target for Showcase gallery/cover use, with:

- Selected asset.
- Role (cover/gallery/service attachment).
- Sort order and caption/alt text.
- Publication status and publish/unpublish actor/timestamps.
- Optional offering-version association where the asset illustrates a specific service.

Uploading is not publishing. Marketplace display permission and optional platform-promotion consent are separate, versioned records. Do not infer promotional consent from a Showcase attachment.

### 7.3 Restricted verification and inventory evidence

- Provider verification evidence belongs to the Provider Entity/application.
- Inventory evidence must be scoped to the Provider Entity that owns the referenced resource.
- Keep restricted verification and operational supply evidence private, reviewer-only where appropriate, scanned, audited and retention-controlled.
- Never treat public Showcase assets as verification evidence by default.
- Remove Organization as an authorization shortcut from evidence downloads and upload ownership checks.

## 8. Authorization architecture

### 8.1 New central contract

Introduce a single provider authorization contract (name illustrative: `assertProviderEntityAuthority`) that:

1. Accepts authenticated `userId`, `providerEntityId`, and a narrowly defined action.
2. Loads Provider Entity ownership and lifecycle state from the database.
3. Confirms the caller is the active individual owner or designated business representative.
4. Applies action-specific rules (e.g. edit profile, submit application, manage offering, manage inventory, manage evidence, publish Showcase).
5. Rejects suspended/closed entities for prohibited writes while preserving allowed history/customer-resolution operations.
6. Never accepts a client-supplied Organization ID as proof of authority.

No staff/role matrix should be introduced in Phase 1. Platform reviewer authority remains a separate platform permission.

### 8.2 Authorization invariants

- Organization OWNER/ADMIN/MEMBER cannot manage a Provider Entity without being its accountable owner/representative.
- Provider owner/representative cannot manage an Organization without its separate Organizer relationship.
- Knowing a Provider Entity UUID is insufficient.
- Workspace switching never changes permissions or token claims.
- Category approval, subscription entitlements and operational readiness are separate checks after provider ownership authorization.
- Every nested resource must be checked through its owning Provider Entity, not only by resource ID.
- Customer booking reads remain customer-scoped; provider booking reads require Provider Entity authority.
- Platform review routes require explicit platform roles and audit actor records.
- Revoking/changing a Provider representative does not revoke the person's Organizer access or human login.

### 8.3 API boundary

Target routes should be provider-scoped, for example:

- `POST /vybe/providers` — create/start a Provider Entity.
- `POST /vybe/providers/:providerId/applications` — submit grouped categories.
- `GET /vybe/providers/:providerId/applications` — provider-owned application history.
- `GET /vybe/providers/:providerId/offerings` — provider-owned offering management.
- `POST /vybe/providers/:providerId/offerings` — create an offering.
- `GET/POST /vybe/providers/:providerId/locations` — provider-owned locations.

These are target route shapes, not an approved final API contract. The actual route design must preserve validation, idempotency, cursor pagination, concurrency guards, audit/outbox and current lifecycle invariants.

Legacy `/organizations/:organizationId/vybe/...` management routes should remain temporarily as compatibility adapters only if they resolve the authenticated User to the Provider Entity and prove that the caller is its accountable controller. They must not use Organization OWNER/ADMIN as authorization. Remove them only after frontend and external callers are migrated.

## 9. Migration strategy: expand, backfill, enforce, contract

Use an additive, restartable transition. Do not rename/drop the current owner FK in the same migration that introduces Provider Entity.

### Phase 0 — data and invariant preflight

- The 2026-12-12 production reset was verified to leave all 73 application tables empty while retaining 41 completed Prisma migration records. Re-run exact row counts immediately before migration because this is a point-in-time baseline; verify staging/development independently.
- Record exact row counts for every Vybe, media, booking, inventory, evidence, audit/outbox and Organization table in each target environment.
- Confirm no new rows or external references have appeared since the verified reset; do not assume non-production environments are empty.
- Check orphaned FKs, duplicate provider profiles per Organization, applications with no matching profile, bookings with mismatched profile/offering, and any shared media references.
- Capture migration baseline and backup/snapshot according to the production migration runbook.
- Stop if any legacy Provider record cannot be mapped to a verified accountable owner.

### Phase 1 — additive schema

- Add `VybeProviderEntity`, ownership enum, lifecycle fields and database CHECK constraints.
- Add unique nullable `providerEntityId` to `VybeProviderProfile` with FK/index.
- Add nullable `providerEntityId` to `VybeProviderApplication` with FK/index.
- Add Provider Entity owner/representative constraints and immutable ownership-change audit/history.
- Add Provider Entity scope to `MediaAsset` and evidence records; retain Organization scope during compatibility.
- Add explicit provider Showcase attachment/consent records separately from private evidence.
- Add optional service Organization/engagement context to bookings only after the booking-context migration design is finalized.
- Keep legacy columns intact. Deploy code that understands both old and new records.

### Phase 2 — deterministic backfill

For each existing provider profile:

1. Resolve the current Organization.
2. Identify the real individual/business accountable owner from verified records and platform review.
3. Create exactly one Provider Entity for that provider business.
4. Link the profile to that Provider Entity.
5. Link applications to the same entity only after confirming the application and profile are for the same provider.
6. Do not assume the Organization creator or applicant is the owner unless the authority is verified.
7. Preserve the old Organization FK as legacy provenance.
8. Record source row IDs, mapping decision, reviewer/automation version, timestamp and reconciliation result.

Do not automatically create a Provider Entity for every Organization. An Organization with no Vybe provider remains only an Organization.

### Phase 3 — dual-read/dual-write and authorization cutover

- Deploy provider-scoped reads/writes using the new authorization service.
- For a bounded transition, support legacy data through the verified profile-to-entity link.
- If old API routes remain, adapt them to the Provider Entity authority check; never let them bypass it.
- Stop creating new provider ownership through `organizationId`.
- Ensure all writes, background workers, evidence retrievals, stock/booking operations and admin review paths use the new ownership root.
- Add telemetry for legacy route usage and records missing Provider Entity mapping.
- Do not dual-write two independently authoritative owner IDs indefinitely.

### Phase 4 — constraints and contract

Only after reconciliation:

- Make Provider Entity links mandatory for every active provider profile and provider application.
- Remove Organization FK from `VybeProviderProfile` and `VybeProviderApplication`.
- Remove Organization-based provider authorization and obsolete routes.
- Keep only explicitly named historical provenance/service context fields where required.
- Remove Organization scope from Provider-owned MediaAsset/evidence only after all attachments, access paths and retention behavior are migrated.
- Rename legacy database columns only in a separate low-risk cleanup migration, if still useful.

Every phase must be restartable, idempotent and observable. Backfills must use stable keys and explicit conflict handling, not broad destructive updates.

## 10. Required database invariants and tests

### Entity ownership

- Every active Provider Profile has exactly one Provider Entity.
- Every Provider Entity has exactly one accountable controller matching its ownership type.
- Individual-owned entity cannot also have business representative fields.
- Business-owned entity cannot also have individual owner fields.
- One user may not gain provider control by Organization membership.
- Provider ownership transfer is reviewed, versioned, audited and cannot create an interval with two active controllers.

### Resource ownership

- An offering belongs to one profile/entity.
- Every nested inventory, location, stock, occurrence, resource, accommodation allocation, evidence and booking path resolves to the same Provider Entity.
- Composite FKs that currently enforce profile consistency (notably accommodation property/room-category and resource group relationships) must remain intact.
- Cross-provider resource IDs are rejected even if the caller is authorized for another Provider Entity.

### Booking and context

- Existing confirmed bookings remain attached to the same provider profile/offering and customer.
- Legacy provider Organization provenance is not used for new authorization.
- Standalone bookings have no service Organization context.
- Event/Organization context is populated only through a valid service engagement and event ownership check.
- Existing source holds, stock commitments, room-night allocations, resource occupancies, cancellation and status history remain unchanged.

### Media and evidence

- Provider Showcase assets are Provider Entity-owned, not uploader-owned or Organization-owned by implication.
- Draft/unpublished assets are not public.
- Restricted evidence cannot be attached to public Showcase.
- Revoked promotion consent blocks future promotional use but does not silently remove marketplace display consent.
- Asset access checks enforce Provider Entity ownership and record reviewer access.

### Auth regression

- Existing login, refresh, logout, verification, password recovery and session revocation remain functional.
- Organizer access is unchanged by Provider Entity creation or suspension.
- Provider access is absent until a valid owner/representative relationship exists.
- Revoked representative loses Provider control immediately without losing human login or Organizer access.

## 11. Topological implementation sequence

```mermaid
flowchart TD
  A[Production data and schema preflight] --> B[Provider Entity schema]
  B --> C[Profile and application ownership links]
  C --> D[Owner and representative authorization]
  D --> E[Provider-scoped API and legacy adapters]
  C --> F[Provider media and evidence scope]
  E --> G[Provider inventory and booking authorization]
  F --> H[Showcase publishing and consent]
  G --> I[Reconciliation and invariant tests]
  H --> I
  I --> J[Remove Organization ownership and legacy routes]
  J --> K[Frontend standalone provider workspace]
  K --> L[Subscription and entitlement implementation]
```

**Dependency correction:** Provider Entity ownership and authorization must precede subscriptions. Provider media ownership can be implemented after the entity exists but before Showcase publication. Inventory and booking writes must not be cut over until every nested resource path has regression coverage.

## 12. Open decisions before implementation

1. May one User control multiple individual-owned Provider Entities?
2. May one User represent multiple business-owned Provider Entities?
3. What duplicate-business detection/review policy applies?
4. Which business registration fields are required for each jurisdiction and category? Keep the default minimal and do not require personal identity documents unless separately justified.
5. Is a Provider Entity created as DRAFT before application, or is it created atomically with first application submission? Recommendation: DRAFT first, so onboarding can be resumed safely.
6. Which exact provider lifecycle states and transitions support rejection, resubmission, appeal, suspension, reinstatement, representative change and closure?
7. Which service engagements are required for event-associated offerings, and who accepts them?
8. Which legacy Organization-scoped routes must remain as temporary adapters, and for how long?

The database design should not invent answers to these policy questions. The first implementation PR must include a decision record for them or explicitly limit the schema so unresolved choices remain changeable.

## 13. Implementation exit criteria

The ownership transition is complete only when:

- Provider Entity is the authoritative ownership root.
- Individual/business owner and accountable representative rules are enforced in the database and service layer.
- Applications can be submitted without an Organizer Organization.
- Provider routes authorize through Provider Entity, not Organization membership.
- All nested inventory, media, evidence, booking and worker paths enforce the same entity boundary.
- Historical bookings and supply commitments are preserved.
- Organization/event service context is separate from Provider ownership.
- No active provider record is unmapped.
- Existing human login/security records and Organizer behavior remain intact.
- Integration tests prove both allowed and denied cross-entity access.
- Legacy Organization ownership columns and authorization fallbacks are removed only after verified cutover.

**Implementation gate:** this design is ready for review, not deployment. No Prisma migration or route implementation is authorized by this document alone.
