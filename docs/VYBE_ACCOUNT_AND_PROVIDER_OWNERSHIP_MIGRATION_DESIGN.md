# Vybe Account Identity and Provider Ownership Migration Design

**Status:** Historical audit draft. Its separate human Organizer/Provider account-identity proposal is superseded by [Platform Identity and Domain Ownership Architecture](PLATFORM_IDENTITY_AND_DOMAIN_OWNERSHIP_ARCHITECTURE.md), which is authoritative for the one-user/one-login decision. Provider Entity ownership, operational migration safeguards and category/inventory invariants remain useful inputs. No schema or API implementation is authorized by this document.
**Audited baseline:** `main` at `5d5c4648a1523ab67b1193dfd46190b163250df3`.
**Related:** [Provider Identity and Ownership](VYBE_PROVIDER_IDENTITY_OWNERSHIP_DESIGN.md), [Vybe Marketplace Scope Audit](VYBE_MARKETPLACE_SCOPE_AUDIT.md), [Vybe Commerce Integration Audit](VYBE_COMMERCE_INTEGRATION_AUDIT.md).

## 1. Executive finding

The current backend does not implement the approved independent organizer-account and Vybe-provider-account boundary. It has one authenticated `User` identity and models the Vybe provider profile as organization-owned. Provider ownership is therefore embedded in authentication, authorization, application review, evidence, inventory, and booking relationships.

This is a domain-model mismatch, not a route-prefix problem. Adding a provider profile screen or a subscription table without changing the ownership boundary would preserve the coupling and create a second migration later.

The current authoritative direction is one human User and one login, with independently owned and authorized Organizer, Provider and Brand domain entities. Do not introduce separate Organizer and Provider credentials or sessions. The independent Provider Entity, explicit organizer-provider service relationship, provider-scoped authorization and provider-owned subscription principles below remain in force; see the canonical architecture document for the corrected identity model.

## 2. Audited current implementation

### 2.1 Authentication and account model

The current identity flow is user-centric:

- Registration creates a single `User` record with a normalized email and a password credential.
- The email field is globally unique at the user level.
- Login accepts email and password; there is no account-domain or account-context selector.
- Login creates a session using `userId`.
- Refresh rotates the same user session family.
- Access-token authentication resolves the session back to the same user and emits an auth subject of type `user`.
- Organization authorization evaluates that user against organization membership.
- Email verification and password recovery resolve an account from the email address and issue user-scoped action tokens.
- The optional profile phone field is not the login identity and is not a unique account selector in the audited model.

Relevant implementation paths:

- `src/modules/identity/identity.service.ts`
- `src/modules/identity/identity.authentication.ts`
- `src/modules/identity/identity.routes.ts`
- `src/modules/identity/identity.validators.ts`
- `src/modules/organizations/organizations.contracts.ts`
- `prisma/schema.prisma`

**Impact:** the current system cannot safely authenticate two distinct account identities that reuse one email address. A shared email field alone does not solve account selection, recovery or session isolation.

### 2.2 Vybe provider ownership

The audited provider model is organization-rooted:

- `VybeProviderProfile` is uniquely identified by `organizationId`.
- Provider applications carry `organizationId` and `applicantUserId`.
- Submission requires active organization authority, currently OWNER or ADMIN.
- Approval creates or retrieves the provider profile using the application's `organizationId`.
- Category approvals reference the organization-owned provider profile.
- Provider application reads and approvals are organization-scoped.
- Evidence validation is scoped to the organization.
- Provider management authorization is based on organization membership.
- Booking records preserve a `providerOrganizationId` context in addition to provider-profile references.

Relevant implementation paths include:

- `src/modules/vybe-provider/vybe-provider.routes.ts`
- `src/modules/vybe-provider/vybe-provider.db.ts`
- `src/modules/organizations/organizations.contracts.ts`
- `src/modules/vybe-catalogue/`
- `src/modules/vybe-inventory/`
- `src/modules/vybe-accommodation/`
- `prisma/schema.prisma`

**Impact:** an organization is currently treated as the provider owner. The agreed product model instead requires a provider entity that can be independently owned and serve multiple organizations.

### 2.3 Existing capabilities to preserve

The ownership migration must preserve the existing domain capabilities rather than replace them:

- Grouped provider applications with up to three categories and independent category review.
- Category-specific approvals, locations, conditions, expiry, suspension and revocation history.
- Private evidence assets, evidence review decisions and access auditing.
- Offering versions, publication controls and category-specific readiness checks.
- Quantity-pool inventory and holds.
- Capacity-session/time-slot inventory and holds.
- Exclusive-resource inventory and holds.
- Accommodation room-category and per-night allocation holds.
- Food/beverage stock, commercial variants, quote snapshots and stock reservations.
- Inventory lifecycle versions, audit records and outbox events.
- Existing booking commitments and customer-facing history.

Inventory strategies remain category-specific. This migration must not flatten stock, capacity, exclusive resources and room-nights into one generic inventory abstraction.

## 3. Historical target domain model (identity section superseded)

The diagram and account-identity discussion in this section predate the unified one-user/one-login decision. Use the canonical architecture document for the current human identity, Organizer, Provider and Brand relationships. Provider Entity ownership and Organization-provider engagement boundaries remain applicable.

```text
Human / Contact Identity
├── Organizer Account Identity
│   └── Organization memberships
│       └── Events
│
└── Vybe Provider Account Identity
    └── Provider Entity
        ├── Individual owner OR Business owner
        ├── One accountable representative (Phase 1)
        ├── Category applications and approvals
        ├── Offerings and fulfilment locations
        ├── Inventory, holds and reservations
        ├── Evidence, audit and lifecycle history
        ├── Provider-side booking records
        └── Vybe subscription and entitlements

Organization ── authorized service relationship / engagement ── Provider Entity
```

### 3.1 Human/contact identity

A human/contact identity represents the person and verified contact points. It is not itself an authorization principal and does not grant access to organizer or provider resources.

Contact points may be reused across independently authenticated account identities only after the authentication design proves that login, verification, recovery, session issuance and sensitive actions always resolve the intended account.

### 3.2 Account identity

An account identity is a security principal with its own:

- Account domain/type (organizer or provider).
- Credential and authentication lifecycle.
- Session and refresh-token family.
- Authorization context and permissions.
- Verification and recovery lifecycle.
- Status, suspension and revocation behavior.

A person may independently hold an organizer account and a provider account. They must not share account IDs, sessions, permission grants, profile ownership or subscriptions.

A unified sign-in experience may be considered later, but it must preserve explicit account-context resolution and separate security principals.

### 3.3 Provider Entity

The Provider Entity is the commercial and operational owner of Vybe. It is not the same as the representative's login account.

Phase 1 owner types:

- **Individual-owned:** the natural person is the provider owner and accountable account holder.
- **Business-owned:** the business is the legal/commercial owner; one verified natural person is its accountable representative for account control.

Phase 1 excludes joint provider ownership, provider staff accounts, invitations, delegated roles and team management. Representative changes and ownership transfers require platform-reviewed, evidence-backed and audited procedures.

### 3.4 Organization-provider relationship

An organization and provider may have explicit service relationships or engagements. These records describe the commercial/service context and must not:

- Transfer provider ownership to the organization.
- Make the provider an organization member.
- Give organization members provider operational permissions.
- Make an organization subscription pay for a provider subscription by default.
- Delete provider history when the relationship ends.

A booking may need to retain both:

- The owning Provider Entity.
- The organization/event/service-engagement context associated with that booking.

Do not repurpose or discard the existing `providerOrganizationId` without defining its historical meaning and replacement.

## 4. Authentication migration principles

### 4.1 Required security behavior

Before permitting verified contact reuse, the target design must demonstrate:

1. Explicit account-context selection when a contact resolves to multiple account identities.
2. No unauthenticated account enumeration through login, verification or recovery responses.
3. Independent credential lifecycle for each account identity.
4. Account-scoped access tokens, refresh tokens and session revocation.
5. Account-specific email verification and password reset.
6. Sensitive actions that name and verify the target account identity.
7. Recovery of one identity never grants access to another identity.
8. Rate limits and abuse controls that account for shared contact points without leaking account existence.
9. A safe policy for account selection on devices with existing sessions.
10. Auditable account-linking, contact reuse and contact-change operations.

### 4.2 Migration strategy options

These are design alternatives, not approved implementation details:

- **Extend existing User:** retain the existing user as the human/account principal and add explicit account-domain identities. This may minimize disruption to existing user references but risks leaving legacy authorization assumptions attached to the wrong entity.
- **Introduce AccountIdentity alongside User:** retain User as the legacy/person record while sessions and domain permissions progressively move to AccountIdentity. This creates a clearer boundary but requires a broad, staged migration of session and authorization contracts.

Do not choose between these options until every consumer of `req.auth.subjectId`, `Session.userId`, user foreign keys, action tokens, audit actors and organization permissions has been inventoried.

### 4.3 Existing sessions

Do not silently reinterpret existing organizer sessions as provider sessions. The implementation plan must choose a controlled migration or reauthentication boundary, invalidate or rotate credentials where necessary, and ensure existing organizer access is not accidentally expanded.

## 5. Provider ownership migration principles

### 5.1 New ownership root

Introduce a Provider Entity as the owner of provider operations. Applications, approvals, offerings, fulfilment locations, inventory, reservations and evidence must ultimately resolve to this entity.

The final schema must distinguish:

- Provider owner type and owner reference.
- Account identity allowed to act for the provider.
- Business representative and evidence of authority.
- Provider category approvals.
- Organization-provider service relationships.
- Provider subscription and entitlement scope.

Do not make the representative the legal owner of a business-owned provider.

### 5.2 Existing data mapping

Existing organization-scoped provider data cannot be blindly assigned to an individual or business. A verified mapping exercise is required.

For each legacy provider profile/application:

1. Identify the real-world provider owner from submitted application and supporting evidence.
2. Determine whether the owner is an individual or a business.
3. Verify the accountable representative and authority evidence where business-owned.
4. Create or map the Provider Entity.
5. Map applications and category approvals without losing review history.
6. Map offerings, locations, inventory and reservations to the Provider Entity.
7. Preserve existing organization/event context separately where it is historically meaningful.
8. Record mapping provenance, reviewer, timestamp, source IDs and confidence/exception state.
9. Quarantine ambiguous records for manual resolution; never infer ownership from organization OWNER/ADMIN membership alone.

### 5.3 Preserve operational invariants

Migration must preserve:

- Primary IDs where feasible, or provide immutable crosswalks where IDs must change.
- Active holds, confirmed bookings and customer commitments.
- Inventory balances, allocation history and expected-version counters.
- Immutable offering and commercial quote snapshots.
- Evidence provenance and access controls.
- Audit and outbox history, idempotency keys and deduplication semantics.
- Category approval status and effective restrictions.

No migration may silently release holds, cancel confirmed bookings, reset inventory, erase evidence, or convert an unverified legacy record into verified provider ownership.

## 6. API and authorization contract changes

The current organization-scoped provider routes are not a sufficient long-term provider authorization contract.

The target API must:

- Resolve the authenticated Provider Account Identity.
- Resolve the Provider Entity it is authorized to operate.
- Check provider ownership/representative authority and provider status.
- Check category approval independently from subscription entitlements.
- Check feature/capacity entitlements independently from authorization.
- Retain organization/event context only for explicit service engagement operations.
- Keep platform reviewer authority separate from provider ownership.
- Enforce conflict-of-interest controls for review decisions.

Organization membership must not be used as a proxy for provider ownership. Existing organization-scoped routes may be retained temporarily as compatibility adapters only if their behavior is explicit, constrained and auditable.

## 7. Subscription boundary

The Vybe subscription owner is the Provider Entity.

The subscription must not be owned by:

- The human/contact identity.
- The provider representative's login account.
- An organizer account.
- An organizer organization.

A separate authorized billing relationship may allow an organization or other payer to fund a provider subscription. Payment authority does not grant provider ownership, account access or operational permissions.

Subscription work is blocked until Provider Entity ownership and provider authorization are established.

## 8. Dependency graph and implementation sequence

```text
Audit current identity and provider consumers
                │
                ▼
Account identity + authentication target contract
                │
                ▼
Provider Entity + ownership / representative model
                │
                ▼
Provider-scoped authorization contract
                │
                ▼
Applications + category approvals migration
                │
                ▼
Offerings + locations + inventory + evidence migration
                │
                ▼
Bookings + organization-provider engagements
                │
                ▼
Provider subscription + entitlement implementation
```

Recommended phases:

1. **Contract inventory:** trace all user/session/auth subject consumers and every organization-scoped provider relation.
2. **Identity design:** choose AccountIdentity strategy, contact model, account selection, recovery and session migration.
3. **Provider foundation:** define Provider Entity, ownership, accountable representative, verification and lifecycle.
4. **Authorization:** introduce provider-scoped permission checks and reviewer separation.
5. **Application migration:** migrate applications and category approvals with full provenance.
6. **Operational migration:** migrate offerings, locations, inventory, evidence and reservations while preserving invariants.
7. **Engagement and booking context:** separate provider ownership from organization/event context.
8. **Commercial layer:** attach provider subscription and entitlements to Provider Entity.

Do not parallelize phases whose contracts are dependencies for each other.

## 9. Acceptance criteria before implementation approval

### Authentication

- A person can hold independent organizer and provider identities.
- Contact reuse, if enabled, cannot cause ambiguous authentication or recovery.
- Access and refresh tokens are scoped to one account identity.
- Existing organizer permissions remain unchanged.
- Cross-account access tests prove isolation.

### Provider ownership

- Individual and business ownership are represented without conflating owner and representative.
- One accountable representative is enforced for business-owned providers in Phase 1.
- Provider Entity can serve multiple organizations without membership or ownership transfer.
- Provider authorization does not depend on organization OWNER/ADMIN roles.
- Ownership and representative changes are reviewed and auditable.

### Data migration

- Every legacy provider record is mapped, explicitly marked unresolved, or quarantined.
- Existing approvals, evidence, inventory, holds, reservations and bookings remain traceable.
- No customer commitment or inventory invariant is violated.
- Migration is idempotent, observable and has a tested recovery/rollback plan.
- Historical organization context remains available without implying provider ownership.

### Commercial

- Provider subscription and entitlements attach to Provider Entity.
- Billing authorization does not grant ownership or permissions.
- Category approval, compliance and safety remain independent from paid tier.

## 10. Open decisions and implementation blockers

The following require product or technical resolution:

- Whether one individual may own multiple Provider Entities.
- Whether one business may own multiple Provider Entities.
- Whether one person may represent multiple businesses.
- How account selection is presented when contacts are shared.
- Whether to extend User or introduce AccountIdentity alongside it.
- Credential migration and existing-session reauthentication strategy.
- Contact verification, contact changes, recovery and account enumeration controls.
- Jurisdiction-aware business evidence and representative authority verification.
- Provider draft creation timing: before application submission or at submission.
- Legacy organization-provider ownership evidence and exception handling.
- Provider suspension, rejection, appeal, reinstatement, transfer and closure details.
- Exact booking context and historical meaning of `providerOrganizationId`.
- Service engagement lifecycle and which organization/event actions may be performed by a provider.

## 11. Explicit implementation gate

This document records an audited current-state mismatch and a proposed target architecture. It does **not** authorize:

- Prisma schema changes.
- Database migrations or production data updates.
- Authentication/session changes.
- Provider route, service or authorization changes.
- Frontend account-selection or provider workspace changes.
- Subscription implementation.

Implementation requires approval of the target identity and provider ownership contracts, a complete relation/consumer inventory, a staged migration plan, acceptance tests, and an explicit implementation decision.
