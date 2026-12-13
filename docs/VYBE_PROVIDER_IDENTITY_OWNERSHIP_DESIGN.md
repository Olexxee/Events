# Vybe Provider Identity, Ownership and Phase 1 Lifecycle

**Status:** Historical provider-domain design. Its separate Organizer/Provider login-account requirement is superseded by [Platform Identity and Domain Ownership Architecture](PLATFORM_IDENTITY_AND_DOMAIN_OWNERSHIP_ARCHITECTURE.md). Provider Entity ownership, one accountable business representative, category approval, subscription boundaries and Phase 1 staffing exclusions remain relevant. No schema or API implementation is authorized by this document alone.  
**Scope:** Independent Vybe provider identity, account separation from organizers, ownership, category approval, subscription boundary, lifecycle, and migration principles.  
**Related documents:** [Vybe Marketplace Scope Audit](VYBE_MARKETPLACE_SCOPE_AUDIT.md), [Vybe × Commerce Integration Audit](VYBE_COMMERCE_INTEGRATION_AUDIT.md), [Vybe Provider Platform Cancellation Design](VYBE_PROVIDER_PLATFORM_CANCELLATION_DESIGN.md).

## 1. Executive decision

Vybe providers are independent platform participants and commercial entities. They are not organizer accounts, organizer organizations, or an extension of organizer permissions.

A person uses one human User account and one login across the platform. That user may independently own or represent an Organizer Organization and a Vybe Provider Entity. The entities, permissions, profiles, subscriptions and operational workspaces remain separate. Organizer status never grants Provider access, and Provider approval never grants Organizer authority.

A Vybe provider may serve multiple organizer organizations through explicit service relationships. Such a relationship is a customer/supplier or service engagement boundary; it does not make the provider part of the organizer organization, transfer ownership, or grant organizer members access to provider operations.

Phase 1 deliberately excludes staffing and team management. Establishing provider identity, accountable ownership, approval, subscription ownership, and operational boundaries takes priority.

## 2. Locked product decisions

| Area                          | Decision                                                                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Organizer/provider separation | One human login; independent Organizer and Provider domain entities, ownership and authorization. Organizer status never grants Provider access.   |
| Same natural person           | A person may separately own an organizer account and a provider business/account, but the identities and permissions remain independent.           |
| Provider ownership            | A provider is independently owned by an individual or a business. The exact business representative and multi-owner rules remain design decisions. |
| Organization relationships    | A provider may serve multiple organizer organizations through explicit service relationships. No ownership or permission inheritance.              |
| Subscription owner            | The Vybe provider entity owns its subscription and entitlement scope.                                                                              |
| Category approval             | Approval is provider/category-specific and independent of subscription tier.                                                                       |
| Free tier                     | A provider may operate every category for which it is approved, within Free-tier basic limits.                                                     |
| Shared allowances             | Managed locations and active offerings use provider-wide allowances, not a separate allowance per category.                                        |
| Confirmed bookings            | No monthly cap on confirmed customer bookings at any tier.                                                                                         |
| Staffing                      | Excluded from Phase 1: no staff accounts, invitations, team roles, staff allowances, or team management.                                           |
| Inventory                     | Retain category-specific inventory models. Do not collapse quantity, time-slot, exclusive-resource, and room-night supply into one generic model.  |

## 3. Domain boundaries

### 3.1 Organizer domain

The organizer domain remains responsible for:

- Organizer account and organization identity.
- Organizer approval and organization membership.
- Event ownership and event permissions.
- Organizer subscription and its entitlements.
- Organizer-to-provider service requests or engagements.

Organizer approval does not authorize Vybe provider operations. Organizer subscription does not pay for or unlock Vybe provider entitlements by default.

### 3.2 Vybe provider domain

The Vybe provider domain is responsible for:

- Independent provider identity and ownership.
- Provider account access for the accountable owner.
- Provider verification and compliance evidence.
- Category applications and category-specific approval.
- Provider-owned offerings, locations, inventory, reservations, and operational history.
- Provider subscription, billing authorization, and entitlements.
- Explicit service relationships with organizer organizations.

A provider's category approval, provider subscription, and operational inventory state are separate controls. None substitutes for another.

### 3.3 Service relationship is not organizational membership

A provider may fulfil services for multiple organizers. Represent this as a bounded service relationship or engagement, not as provider ownership by an organizer.

The relationship may eventually record:

- Provider and organizer organization identifiers.
- Service scope and category.
- Event or location scope where relevant.
- Agreement/engagement status and effective dates.
- Who initiated and accepted the relationship.
- Commercial terms or references, if a later contract domain requires them.

It must not:

- Transfer provider ownership.
- Grant organizer members access to provider inventory or account settings.
- Grant provider users organizer event-management permissions.
- Merge billing accounts or subscriptions.
- Cause provider data to be deleted when the relationship ends.

Detailed contract, enquiry, and acceptance workflows are outside this identity design and require their own product/API design.

## 4. Provider ownership and account model

### 4.1 Provider principal

A provider must have an independent provider identity. Its owner may be:

- An individual acting as an independent provider; or
- A business entity acting as the provider.

The provider identity is the durable owner boundary for provider offerings, supply, bookings, category approvals, subscription, and history.

The provider account must not be represented merely by an organizer organization ID. Existing organization-scoped implementation is a migration concern, not the target ownership model.

### 4.2 Account separation and contact reuse

- Provider onboarding begins through the Vybe provider journey, not by silently adding a provider role to an organizer account.
- Organizer and provider are separate domain entities and authorization contexts, not separate human login accounts. The same User may own/represent both.
- Organizer credentials do not automatically confer provider access; provider credentials do not automatically confer organizer access.
- No automatic profile, organization membership, role, subscription, or entitlement synchronization is allowed between the two domains.
- The same natural person may independently hold both account identities.
- One User has one login email, credential and recovery lifecycle. There is no cross-account contact reuse or account-selection problem because there are not duplicate Organizer and Provider user accounts.
- After sign-in, the user may select an authorized workspace. Workspace selection is navigation only; the backend independently authorizes every request against the relevant domain entity.
- Account recovery and sensitive actions must identify the target account explicitly. Recovery of one identity must not grant access to the other.
- The human credential and session authenticate the User only. Domain permissions are independently granted and checked; the same login does not imply shared business ownership or permissions.
- Internal fraud, identity, or compliance systems may detect common beneficial ownership, but that must not merge product accounts or grant cross-domain permissions.

This is a product-level contact policy. The implementation must be checked against the current authentication provider's uniqueness constraints before API/schema design. If the current authentication system cannot safely support contact reuse and account selection, document the limitation and propose a migration; do not silently weaken account separation.

### 4.3 Business ownership and accountable representative

Phase 1 supports two provider owner types:

1. **Individual-owned provider:** the natural person is the provider owner and the single accountable account holder.
2. **Business-owned provider:** the legal business entity is the provider owner. One verified natural person is recorded as its sole accountable representative for the Vybe provider account.

For a business-owned provider:

- The business remains the legal/commercial owner; the representative is not personally substituted as the provider owner.
- The representative must provide identity verification and evidence that they are authorized to act for the business. Evidence requirements must be jurisdiction-aware and proportionate; accepted evidence and review rules belong in the verification policy.
- Only the designated representative can control the provider account in Phase 1.
- Changing the representative requires a platform-reviewed, auditable process with evidence of the new representative's authority. The former representative's access is revoked as part of the approved change.
- The representative cannot create staff accounts, delegate access, or appoint additional operators in Phase 1.
- Provider subscription ownership remains with the provider entity. A separately authorized payer may fund it without acquiring ownership or account-control rights.

**Joint provider ownership is out of scope for Phase 1.** The provider has one accountable owner: the individual in the individual-owned case, or the business entity with one designated representative in the business-owned case. Beneficial ownership disclosure may still be required by verification/compliance policy, but it does not create multiple application account owners.

Ownership transfer is not self-service in Phase 1. It requires platform review, evidence, an explicit ownership-change record, and a controlled transfer of account control, subscription continuity, and existing customer commitments.

This is not a staffing subsystem. It is the minimum accountable control path required to operate an individual- or business-owned provider safely.

## 5. Provider lifecycle

The lifecycle should distinguish provider identity status, category approval status, subscription status, and operational readiness.

### 5.1 Proposed provider lifecycle

| State     | Meaning                                                | Permitted behavior                                                                                           |
| --------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| DRAFT     | Registration started but not submitted                 | Owner may complete registration; no public provider activity.                                                |
| SUBMITTED | Provider identity/ownership application submitted      | Review and evidence requests; no category operations until separately approved.                              |
| ACTIVE    | Provider identity accepted and account operational     | May manage approved categories subject to subscription entitlements and operational readiness.               |
| SUSPENDED | Provider-level restriction imposed                     | Block prohibited new activity; preserve records and existing customer commitments for controlled resolution. |
| CLOSED    | Provider has been closed through an authorized process | No new activity; retain records according to legal, audit, and retention requirements.                       |

This is a proposed lifecycle, not a finalized status enum. Rejection, resubmission, appeal, and reinstatement transitions must be specified before implementation.

### 5.2 Category application and approval

Each category has an independent application and approval state. A provider can be approved for one category and pending or rejected for another.

- Provider identity acceptance does not approve every category.
- Category approval does not depend on subscription tier or payment.
- A Free provider may operate every approved category within Free limits.
- Category suspension blocks new activity in that category without automatically suspending unrelated approved categories.
- Category-specific evidence, compliance, inventory readiness, and publish-readiness checks remain category-specific.
- The provider must not publish/book an offering in a category until the required category approval and operational readiness conditions are met.

The category taxonomy and required evidence remain governed by the separate marketplace scope and category-readiness design.

### 5.3 Subscription relationship

The provider entity owns one provider subscription covering its approved categories. Subscription tiers control commercial capacity and advanced capabilities, not permission to obtain category approval.

- Category activation does not create a separate subscription or category fee by itself.
- A provider may have one subscription and separate category-specific entitlements.
- Shared limits such as managed locations and active offerings are provider-wide.
- Inventory limits remain category-specific where the underlying supply model requires it.
- Confirmed customer bookings are not subject to a monthly subscription cap.
- A payer may be authorized to fund the provider subscription without acquiring provider ownership or operational authority.
- Organizer subscriptions and ticket transaction fees remain separate commercial products.

A subscription lapse or downgrade must not delete provider records, inventory history, or confirmed customer commitments. Exact grace periods, failed-payment states, and renewal/cancellation policy remain in the central commercial lifecycle design.

## 6. Suspension, closure, and customer commitments

Suspension must be scoped and reasoned:

- **Provider-level suspension:** blocks new activity across the provider where required by a platform, identity, fraud, or safety decision.
- **Category-level suspension:** blocks new activity only in the affected category.
- **Subscription restriction:** limits new capacity-consuming actions according to commercial policy; it is not a compliance suspension.
- **Offering/inventory pause:** controls a specific offering or supply source and must not be confused with provider suspension.

For all suspension types:

- Preserve historical records, evidence, audit trails, and booking provenance.
- Do not silently cancel confirmed customer bookings.
- Maintain a controlled path to resolve, fulfil, or cancel existing commitments under approved booking policies.
- Do not release inventory or issue refunds merely because a provider or category is suspended; follow the relevant booking and financial policies.
- Record actor, reason, scope, effective time, and any review/reinstatement decision.

Closure must be explicit and auditable. It must not cascade-delete bookings, financial records, evidence, or inventory history. Retention and deletion obligations require a separate policy.

## 7. Phase 1 scope — staffing excluded

The following are explicitly out of scope:

- Staff/member accounts under a provider.
- Staff invitations and acceptance flows.
- Manager, operator, or staff role taxonomies.
- Per-staff permissions and delegated access.
- Staff subscription allowances.
- Staff activity dashboards or team audit views.
- Multi-user provider workspace administration.

Phase 1 supports one accountable provider owner/account-control path. If business ownership requires a designated representative, model only the minimum accountable representative needed for lawful account operation; do not expand this into general team management.

Staffing can be reconsidered after provider identity, ownership, subscription lifecycle, entitlements, and provider operations are stable.

## 8. Existing backend migration implications

The current backend contains substantial organization-scoped provider applications, approvals, offering management, and inventory operations. The target product model is provider-owned. This is a real domain-boundary migration, not a rename of organization IDs.

Migration principles:

1. Introduce the independent provider identity before changing ownership references.
2. Inventory every organization-scoped provider application, category approval, offering, location, inventory record, reservation, evidence asset, audit event, and outbox event.
3. Establish a verified mapping from existing records to provider identities. Do not assume one provider per organization or infer a provider from an organizer membership.
4. Preserve source organization references as historical/provenance or service-relationship data where required.
5. Preserve existing authorization until the replacement provider-owner authorization is implemented and verified; avoid a window where records become unmanageable.
6. Migrate ownership references transactionally or through a versioned, restartable migration with reconciliation.
7. Preserve confirmed reservations, holds, stock/capacity commitments, evidence, immutable offering versions, and audit history.
8. Introduce provider-scoped authorization and tests before retiring organization-scoped management paths.
9. Maintain API compatibility or version the contract so the frontend is not blocked by a backend ownership cutover.
10. Verify row counts, unmapped records, duplicate mappings, ownership access, category approval behavior, and booking/inventory invariants before cutover.

Do not implement numeric subscription limits against the old organization ownership model. First establish which provider owns each resource and which dimensions are provider-wide versus category-specific.

## 9. Proposed dependency graph

```mermaid
flowchart TD
  A[Provider identity and owner model] --> B[Account separation and authentication context]
  A --> C[Provider lifecycle and verification]
  C --> D[Category application and approval]
  A --> E[Existing data ownership mapping]
  E --> F[Provider-scoped authorization and API contracts]
  D --> G[Operational readiness by category]
  F --> H[Provider subscription ownership]
  H --> I[Shared and category-specific entitlements]
  G --> J[Provider operational activation]
  I --> J
  J --> K[Frontend provider workspace integration]
```

The migration mapping and provider identity must be resolved before subscription limits are implemented. Category approval and subscription activation remain independent dependencies.

## 10. Decisions still required before schema/API implementation

The Phase 1 ownership baseline is now defined: one accountable owner, no joint ownership, one designated representative for a business-owned provider, and separate organizer/provider account identities with controlled contact reuse. The following policy and technical details remain open:

1. **Verification policy:** exact identity and business evidence accepted by jurisdiction, authority checks, evidence expiry, re-verification triggers, and review service levels.
2. **Registration and review:** exact submit, reject, resubmit, appeal, and reinstatement transitions.
3. **Representative-change procedure:** evidence requirements, review authority, emergency replacement, notification, and dispute handling.
4. **Contact/authentication feasibility:** validate email/phone reuse, account selection, credential isolation, and recovery behavior against the current authentication provider and existing unique constraints.
5. **Provider-to-organizer engagement:** whether Phase 1 needs a formal accepted service relationship or whether the existing organizer workflow is sufficient initially.
6. **Legacy mapping:** how existing organization-scoped provider records map to one or more independent providers, based on verified ownership rather than assumptions.
7. **Closure and retention:** account closure, legal retention, and deletion/anonymization policy.
8. **Ownership transfer execution:** platform review authority, evidence, notifications, subscription continuity, and treatment of existing commitments.

These are implementation and operational policy gates; they do not reopen the Phase 1 ownership decisions recorded above.

## 11. Phase 1 acceptance criteria

The design is ready to move toward implementation only when:

- Provider identity and owner types are unambiguous.
- Organizer and provider authentication/authorization contexts are separate and tested.
- No organizer role or organization membership grants provider ownership or provider permissions.
- A provider can serve multiple organizers without sharing ownership or account access.
- Category approval is independent of subscription tier.
- Provider subscription ownership is provider-scoped.
- Staffing is absent from Phase 1 scope and API contracts.
- Existing provider records have a verified migration mapping and no confirmed bookings or inventory commitments are orphaned.
- Provider suspension, category suspension, subscription restriction, and offering pause have distinct effects.
- API contracts support the frontend without exposing organization IDs as a substitute for provider identity.

**Implementation gate:** this document records product boundaries and proposed lifecycle behavior. It does not authorize migrations, schema changes, route changes, or production data updates. Those require a follow-up implementation plan and explicit approval.
