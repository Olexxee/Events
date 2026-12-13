# Platform Identity and Domain Ownership Architecture

**Status:** Canonical product/architecture decision, 2026-12-12. Documentation only; no schema, API, authentication or production changes are authorized by this document alone.  
**Scope:** Human login identity, Organizer, Vybe Provider, Organization, Brand, authorization, subscription ownership and migration foundations.  
**Supersedes:** Conflicting account-separation language in `VYBE_PROVIDER_IDENTITY_OWNERSHIP_DESIGN.md` and `VYBE_ACCOUNT_AND_PROVIDER_OWNERSHIP_MIGRATION_DESIGN.md`. Those documents remain useful for provider lifecycle and operational migration details, but this document is authoritative for the human identity and domain ownership model.

## 1. Executive decision

The platform will use **one human user account and one login per person**, with independently owned and authorized business/domain entities beneath that identity.

A person may organize events and separately own or represent a Vybe provider business without creating another login. This does not combine the businesses, permissions, subscriptions, profiles or operational workspaces.

The earlier proposal for separate Organizer and Provider login identities is rejected. It would create avoidable credential, recovery and account-switching friction without being necessary to isolate domain permissions.

The target model is:

- One `User` is the human authentication principal.
- Organizer, Provider and Brand are separate domain entities/capabilities, not separate human login accounts.
- A user must explicitly establish each domain relationship. Organizer approval never grants provider access; provider approval never grants organizer access.
- A single authenticated user may switch between authorized workspaces. The switcher is navigation only; every API operation independently checks domain ownership and permissions.
- A business-owned Provider Entity remains owned by the business. One designated natural-person representative controls it in Phase 1.
- A single accountable organizer user controls each Organization in Phase 1. Additional organizer members, administrators, staff and delegated access are excluded for now.

## 2. Current-state baseline and data-migration impact

The audited backend currently has:

- `User` as the authentication identity, with globally unique email.
- `PasswordCredential` linked to `User`.
- `Session` linked to `User`.
- User-scoped identity action tokens and recovery/verification flows.
- `UserProfile` as a one-to-one personal profile.
- `Organization` and `OrganizationMembership`, where the schema currently permits OWNER, ADMIN and MEMBER memberships.
- `VybeProviderProfile` uniquely rooted in `organizationId`.
- Provider applications that require an `organizationId` and organization OWNER/ADMIN authority.
- Provider-side operations and media records that still carry organization scope.

**Verified production baseline after the user-authorized 2026-12-12 application-data reset:** all 73 application tables were confirmed at zero rows; `_prisma_migrations` retained 41 completed migration records. Schema, indexes and constraints were preserved. This is a post-reset point-in-time verification, not a guarantee that rows have not been created since that check or that non-production environments are empty. Cloudinary objects were not deleted by the database reset.

**Consequence:** there were no production Organizer, Provider, Brand, media-reference, booking or operational business rows to map at the time of post-reset verification. Existing `User`, password credential and account-security records were preserved. Do not reset passwords, rotate all sessions or recreate users merely to introduce the new domain model.

Before the first schema migration, repeat read-only row counts against the target environment and verify the current baseline. If any new business rows exist, stop and produce a mapping plan rather than assuming the database is empty.

## 3. Human identity and authentication

### 3.1 One user, one login

Retain `User` as the single human authentication principal for Phase 1.

- One normalized login email per user under the current uniqueness rule.
- One credential lifecycle for that user.
- One recovery and verification lifecycle for that user.
- Sessions and refresh-token families remain associated with that user.
- No separate Organizer Account or Provider Account credentials.
- No duplicate user records to represent a second business activity.
- No account-type selector at login.

The existing identity implementation is a suitable starting point. Do not introduce an `AccountIdentity` table solely to simulate separate Organizer and Provider logins.

If the product later needs delegated operators, enterprise SSO, legal-entity login principals or stronger account partitioning, revisit the authentication principal model as a separate architecture decision. Those are not Phase 1 requirements.

### 3.2 Workspace context is not an authorization grant

After login, the frontend may show the workspaces the user is entitled to access:

- Organizer workspace(s)
- Vybe Provider workspace(s)
- Brand management context(s), where authorized

Selecting a workspace changes the UI context only. It must not mutate the user's role, issue a more privileged token, or trust a client-supplied owner ID.

For every request, the backend must:

1. Authenticate the user.
2. Resolve the requested domain entity from a route/resource identifier.
3. Verify the user's active ownership or explicit authority relationship to that entity.
4. Check entity lifecycle state and domain-specific permission.
5. Check category approval, operational readiness and subscription entitlements independently where relevant.

A user who knows another entity's UUID must not gain access by changing a URL or request body.

### 3.3 Security invariants

- Password reset or email verification acts on the one human user account, not on an inferred product role.
- Removing a user's provider relationship must not remove their organizer access, or vice versa.
- Suspending a provider must not suspend the person's human login or organizer business automatically.
- Organizer approval must not create a provider entity or provider approval.
- Provider approval must not create an organizer organization or organizer authority.
- Session revocation remains user-scoped. Domain relationship revocation is separately enforced by authorization checks.
- Audit records should identify the acting `userId` and the affected domain entity.

## 4. Organizer and Organization

### 4.1 Phase 1 single-accountable-organizer rule

Each Organization has exactly one active accountable organizer user in Phase 1.

- The accountable organizer is the only user permitted to manage that Organization and its event operations.
- No additional OWNER, ADMIN or MEMBER workspace access is offered in Phase 1.
- Organization membership must not be used as a general team/staff system.
- The backend must enforce the rule; frontend hiding is insufficient.
- A database constraint should prevent more than one active accountable organizer relationship per Organization.
- The service layer must prevent creation of a second active owner and provide a reviewed ownership-transfer path.
- Historical membership rows may remain for audit, but inactive historical records must not grant access.

The current schema's OWNER/ADMIN/MEMBER role enum and multiple-membership capability do not satisfy this rule. Implementation must simplify or constrain the model deliberately rather than silently leaving ADMIN and MEMBER as usable escape hatches.

Whether one human user may control more than one Organization is a separate capacity/product decision. It must not be inferred from the one-user-per-organization rule.

### 4.2 Personal organizer profile

- One personal organizer profile belongs to the human `User`.
- It represents the person's professional identity, not an Organization.
- It may be associated with multiple Organizations through explicit, authorized relationships and verified contribution history.
- Leaving an Organization does not transfer or delete the personal profile.
- Ordinary attendees do not receive public organizer profiles.
- Profile publication is not organizer approval and does not grant event permissions.

### 4.3 Organization profile

An Organization profile represents the event-operating business/entity. It is not the same as the personal organizer profile or a Brand profile.

Organization ownership and management remain subject to the single-accountable-organizer rule above.

## 5. Vybe Provider Entity

### 5.1 Independent provider ownership

Introduce an independent Provider Entity as the owner of Vybe operations. It must not be represented by `organizationId` and must not depend on organizer membership.

Phase 1 supports:

- **Individual-owned provider:** the authenticated User is the provider owner.
- **Business-owned provider:** a separate business entity is the provider owner, with one designated natural-person representative authorized to operate it.

The same User may be the accountable organizer of an Organization and the owner/representative of a Provider Entity. These are distinct relationships, not one combined role.

### 5.2 Provider application

A signed-in user may apply for a Provider Entity without first creating or joining an organizer Organization.

The application must capture whether the provider is individual-owned or business-owned, the relevant owner identity, the accountable representative where applicable, and the selected service categories.

Preserve the existing product decisions:

- One grouped application may request one to three categories.
- Category approval is independent per category.
- Provider identity approval does not automatically approve every category.
- A Free provider may operate every approved category within Free limits.
- Provider-wide location and active-offering allowances remain provider-wide.
- Confirmed customer bookings have no monthly subscription cap.
- Provider staffing, staff accounts, invitations, team roles and delegated access remain excluded from Phase 1.

### 5.3 Provider operations

The Provider Entity owns:

- Applications and category approvals.
- Offerings and immutable offering versions.
- Fulfilment locations.
- Category-specific inventory, holds, allocations and reservations.
- Provider evidence and verification history.
- Provider-side booking records and operational history.
- Vybe subscription and entitlements.

Provider authorization must resolve from the Provider Entity ownership/representative relationship. Organization OWNER/ADMIN membership must never be used as a substitute.

### 5.4 Provider-to-organization relationship

A Provider Entity may serve multiple Organizations. This is an explicit service relationship or engagement, not organization membership.

It may carry service scope, category, event/location context, status, effective dates and acceptance provenance. It must not transfer provider ownership, grant organizer workspace access, or merge subscriptions.

A booking must preserve both:

- The Provider Entity that owns and fulfils the service.
- The Organization/event/engagement context associated with the transaction, where applicable.

Do not reinterpret the current `providerOrganizationId` field until its booking-context meaning has been audited.

## 6. Brand entity and profile

A Brand is a separate discoverable business identity. It is not an alias for a User, Organization or Provider Entity.

Phase 1 design principles:

- Brand has its own stable entity ID and profile lifecycle.
- Brand ownership/control is explicit and auditable.
- A Brand may be associated with an Organization, a Provider Entity, or both, but those associations do not imply ownership of each other.
- A Brand may be operated by a business that also owns a Provider Entity; the records remain separate.
- A personal organizer profile is not a Brand.
- Existing organization logo/cover fields are not a substitute for a Brand entity.
- Brand administration must not create additional organizer team members or provider staff accounts.

Use explicit relationship tables/foreign keys for supported owner and association types. Avoid an unconstrained polymorphic `ownerType + ownerId` pair that cannot enforce referential integrity. The final Brand ownership cardinality and whether one Brand may have multiple controlling entities remain schema-design gates.

A Brand subscription, if introduced, belongs to the Brand entity or its explicitly designated commercial owner—not automatically to the human user, Organization or Provider Entity. The authorized payer may be separate from the owner.

## 7. Subscriptions, billing and entitlements

Subscriptions attach to the domain entity receiving the product capability:

| Product                                 | Subscription/entitlement owner                                           |
| --------------------------------------- | ------------------------------------------------------------------------ |
| Organizer                               | Organization                                                             |
| Vybe                                    | Provider Entity                                                          |
| Brand                                   | Brand entity, subject to final commercial design                         |
| Personal organizer profile enhancements | Personal User profile or a separately approved payer/entitlement subject |

A central billing account or payer may fund multiple subscriptions, but payment authority must not confer ownership, workspace access or domain permissions.

Keep separate:

- Domain ownership.
- Billing payer.
- Subscription contract.
- Product entitlements.
- Compliance/category approval.
- Operational readiness.

Do not let a paid tier bypass provider approval, organizer authorization, moderation or safety controls.

## 8. Provider Showcase, media and restricted verification ownership

The current `MediaAsset` model requires `organizationId`, which is incompatible with independent Provider Entity and Brand ownership if reused unchanged. New media ownership must be entity-scoped and must not rely on Organizer membership.

### 8.1 Provider Showcase

**Provider Showcase** is the customer-facing collection of provider photos, videos, portfolio links and examples of work. Use this name in onboarding, the provider workspace, discovery and platform copy.

Approved copy direction:

- Heading: **“Show us what you bring to the experience.”**
- Supporting text: “Add photos, videos or links that show the services and experiences you offer. Help customers discover your style, understand your offerings and see what makes your business worth choosing.”

Provider Showcase supports:

- Provider profile galleries and cover images.
- Relevant Vybe discovery and category listings.
- Media associated with a specific service, product, venue, facility or experience.
- Optional website and social portfolio links.

The provider controls selection, ordering, captions and publication. Uploading is not publication. Assets must pass upload safety and moderation checks before public display.

### 8.2 Permissions and promotional use

Keep three permissions distinct:

1. **Profile and marketplace display:** explicit permission to display selected assets on the provider profile and relevant marketplace listings.
2. **Platform promotion:** separate optional opt-in for the platform's official website, social channels, campaigns and promotional materials.
3. **Third-party use:** no default right to share assets with advertisers, sponsors or unrelated third parties; obtain a separate explicit agreement.

Do not bundle optional promotional reuse into mandatory provider terms. Record the consent purpose, version, actor, timestamp and applicable asset/scope. Provide withdrawal and takedown workflows. Explain that withdrawal stops future use within a stated operational period but cannot recall copies already distributed or cached.

Providers must have appropriate rights to uploaded content. Where identifiable people appear, require appropriate permission for the intended display and promotional use. Provide a rights/privacy complaint and takedown route.

### 8.3 Restricted verification records

Do not treat ordinary Showcase media as private evidence. Restricted verification records exist only when an approved category and jurisdiction require a specific licence, permit or operational check.

They are never public profile content and never used for marketing. Restrict access to authorized reviewers, use short-lived authorized retrieval, audit every access and define retention/deletion. Do not create a generic upload bucket or default identity-document collection.

### 8.4 Technical media boundaries

Before implementation, define an owner-scoped media contract supporting User, Organization, Provider Entity and Brand ownership without weakening access controls.

Preserve:

- Upload ownership checks and entity-scoped authorization.
- File type/size limits, content inspection and malware scanning.
- Moderation and publication status.
- Attachment provenance and audit history.
- Retention, deletion and takedown controls.
- Separation between public Showcase media and restricted verification records.

Public delivery must be explicit and must not expose draft, unpublished or restricted assets. Provider media ownership must not be inferred from an associated Organizer Organization.

## 9. Required domain authorization matrix

| Action/resource                   | User relationship required                             | Explicitly insufficient                                          |
| --------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------- |
| Manage Organization               | Its one active accountable organizer relationship      | Being a Provider owner or Brand controller                       |
| Manage personal organizer profile | Profile owner User                                     | Organization membership alone                                    |
| Manage Provider Entity            | Individual owner or designated business representative | Organizer membership or public Brand association                 |
| Submit provider application       | Authenticated User applying as owner/representative    | Existing organizer approval                                      |
| Manage Brand                      | Explicit Brand control relationship                    | Owning an associated Organization/Provider without a Brand grant |
| Manage event                      | Accountable organizer of event's Organization          | Provider relationship                                            |
| Fulfil provider service           | Provider authority plus relevant approval/readiness    | Organizer role                                                   |
| Pay subscription                  | Authorized payer mandate                               | Ownership or workspace permission                                |

Every matrix row requires service-level and integration-test enforcement.

## 10. Migration and implementation strategy

The user reports that only login records exist in the deployed database. If read-only production counts confirm this:

- Preserve existing `User`, `PasswordCredential`, `Session`, identity-action and security records.
- Do not migrate or duplicate login users.
- Create new Organization, Provider Entity, Brand and profile records only through their new domain flows.
- No legacy provider ownership crosswalk is required if the corresponding tables are empty.
- Still verify all relevant table counts before the first migration.
- Existing login sessions should remain valid unless an independent security issue requires revocation.
- New authorization tests must prove that an existing login alone grants no Organizer, Provider or Brand management access.

If any business data is found, stop and produce a record-by-record ownership mapping plan before changing ownership foreign keys.

## 11. Topological implementation sequence

1. **Read-only production data verification:** confirm which tables contain only login/security data and record exact row counts.
2. **Identity regression baseline:** test login, refresh, logout, verification, password recovery and session revocation before schema changes.
3. **Organizer cardinality:** define and enforce one active accountable organizer per Organization; remove Phase 1 multi-user access paths.
4. **Personal and Organization profiles:** define profile ownership and the explicit relationship between personal profile and Organization.
5. **Provider Entity foundation:** add individual/business ownership, accountable representative and provider lifecycle.
6. **Provider application and authorization:** remove the organizer-organization prerequisite; migrate grouped category applications and review contracts.
7. **Provider operations and media:** migrate offering, inventory, evidence and booking ownership while retaining event/organization context.
8. **Brand entity:** finalize control/association relationships and profile lifecycle.
9. **Commercial foundation:** implement subscriptions, billing payer relationships and product-scoped entitlements.
10. **Frontend integration:** one-login workspace switching, standalone provider application, personal/organization/brand profiles and Connect discovery.

Do not parallelize a dependent phase before its ownership and authorization contracts are stable.

## 12. Acceptance criteria

### Human identity

- Existing users retain their login and security records.
- One person uses one login for all authorized product contexts.
- No duplicate User is created for Organizer versus Provider activity.
- Workspace selection does not grant permissions.
- Domain suspension/revocation does not unintentionally disable unrelated domains.

### Organizer

- Exactly one active accountable organizer user per Organization.
- No second active admin/member can manage the Organization in Phase 1.
- Personal organizer profile remains distinct from Organization profile.
- One user cannot access another Organization by changing identifiers.

### Vybe

- Provider application works without an Organizer Organization.
- Individual and business ownership are distinct.
- Business-owned provider has one designated accountable representative.
- Provider approval and category approval remain separate from Organizer status and subscription.
- Provider may serve multiple Organizations without transferring ownership.

### Brand

- Brand has independent identity and explicit control relationships.
- Brand association does not imply ownership or permission.
- Brand profile and Organization profile remain distinct.

### Commercial and operational

- Subscriptions attach to the correct domain entity.
- Payer rights do not grant ownership or workspace access.
- Media/evidence ownership and private access remain enforceable.
- Existing category-specific inventory and booking invariants are preserved.
- Staffing remains excluded from Vybe Phase 1.

## 13. Explicit implementation gate

This document establishes the canonical product and domain-ownership direction. It does not authorize production migrations, schema changes, authentication changes or feature implementation.

The next implementation PR must be narrowly scoped to the first topological dependency and include tests, migration safety, documentation and rollback/recovery considerations. Do not add the public Vybe application UI until the backend provider ownership and application contracts exist.

## 14. Code-level audit confirmation

The following implementation details were checked against the current backend `main` branch:

- `src/modules/organizations/organizations.contracts.ts`: `assertOrganizationAuthority` authorizes by active OrganizationMembership and a caller-supplied allowed-role list. It does not enforce one active user per Organization.
- `prisma/schema.prisma`: OrganizationMembership has a unique Organization/User pair, but no uniqueness constraint limiting an Organization to one active membership. Its role enum includes OWNER, ADMIN and MEMBER.
- `src/modules/organizers/organizers.db.ts`: organizer application submission checks for an active OWNER membership. This is distinct from the desired single-user invariant and does not prevent additional active memberships.
- `src/modules/vybe-provider/vybe-provider.db.ts`: provider application submission, management and evidence operations use organization authority checks; provider profiles are found/created by `organizationId`. This is the direct coupling that must be removed.
- `src/modules/media/media.db.ts` and `src/modules/media/media.service.ts`: media creation and evidence ownership are organization-scoped; uploader authority is checked through organization OWNER/ADMIN membership.
- `prisma/schema.prisma`: `MediaAsset.organizationId` is required. Provider evidence/media cannot become independently provider-owned by changing only the provider profile relation.
- `VybeBooking` retains provider profile and provider organization references. The organization reference must be classified as historical/service/transaction context before it is removed or renamed.
- The current Prisma schema contains no dedicated Brand, Subscription, BillingAccount or Entitlement models. Their ownership boundaries can therefore be designed before those dependencies are introduced.

These are code/schema findings, not a production data inspection. Production row counts still require read-only database access before the first migration.

## 15. Provider Entity technical transition design

The detailed, code-aligned transition plan is maintained in [docs/VYBE_PROVIDER_ENTITY_OWNERSHIP_TRANSITION_DESIGN.md](VYBE_PROVIDER_ENTITY_OWNERSHIP_TRANSITION_DESIGN.md). It defines:

- `VybeProviderEntity` as the independent ownership and authorization root.
- `VybeProviderProfile` retained as a one-to-one operational/profile aggregate during migration, avoiding a risky mass rename of existing resource foreign keys.
- Individual owner versus business entity with one accountable representative, enforced through typed columns and database constraints rather than an unconstrained polymorphic owner reference.
- Provider-scoped application, evidence, media, inventory, booking and API authorization.
- A dedicated Provider-to-Organization engagement boundary.
- Separation of legacy `providerOrganizationId` provenance from any future customer/event service Organization context.
- An additive expand/backfill/enforce/contract migration sequence with explicit reconciliation and regression gates.

The technical design intentionally leaves owner cardinality (whether one User may control multiple Provider Entities) as an explicit product decision. It does not authorize schema or production changes.
