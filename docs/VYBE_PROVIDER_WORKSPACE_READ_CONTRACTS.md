# Vybe Provider Workspace — Read API Contracts

**Status:** Merged in backend PRs #60, #61 and #82  
**Scope:** Organization-scoped provider applications, active approvals and managed offering drafts  
**Boundary:** These reads enable the provider workspace/editor. They do not authorize customer booking or payment actions.

## Authorization

Every route requires an authenticated user and an active organization membership with role OWNER or ADMIN. The backend checks the membership and organization status for every request. Frontend route guards are not an authorization boundary.

A user who submitted an application is not the only person allowed to see its organization-level status. Any currently authorized owner/admin can read the organization's provider application state.

## Routes

| Method | Route                                                                    | Purpose                                          |
| ------ | ------------------------------------------------------------------------ | ------------------------------------------------ |
| GET    | /api/v1/organizations/:organizationId/vybe/provider-applications         | List applications submitted for the organization |
| GET    | /api/v1/organizations/:organizationId/vybe/provider-approvals            | List current and historical category approvals   |
| GET    | /api/v1/organizations/:organizationId/vybe/offerings?limit=20&cursor=:id | Cursor-paginated managed offering list           |
| GET    | /api/v1/organizations/:organizationId/vybe/offerings/:id                 | Read one managed offering and its editable draft |

Existing applicant-scoped GET /api/v1/vybe/provider-applications/mine remains available and unchanged.

## Application response boundary

Organization application reads include:

- application ID, organization ID, applicant user ID, category and lifecycle status;
- service description, supply-authority statement/attestation and submitted/reviewed timestamps;
- requested locations;
- evidence metadata, status and review reason;
- review action/reason history.

They deliberately exclude storageReference and private document URLs. The public media uploader is not a provider-evidence storage system. Do not build private evidence upload or expose storage references until a dedicated private evidence storage/access contract exists.

## Approval response boundary

Approval reads include:

- approval/application IDs and category;
- persisted approval status and computed effectiveStatus;
- approved locations and approval conditions;
- approval timestamp and optional expiry;
- suspension/revocation timestamps and reasons.

effectiveStatus is EXPIRED when the persisted status is ACTIVE but expiresAt is in the past. This is a read-time projection only; the read does not mutate approval history or replace the existing expiry lifecycle.

## Managed offering response boundary

The list is scoped by provider profile organization and returns:

- offering ID, category, lifecycle status and timestamps;
- current published version number;
- latest draft version metadata/content, if present;
- current published version metadata/content, if present;
- a nextCursor for bounded pagination.

Detail returns the managed offering plus its current draft and current published version. Each version includes only active relational media attachments and their public delivery metadata. The editor must use the draft version and its attachment set; public catalogue detail is not a draft-editing contract.

The list cursor is accepted only when it belongs to an offering in the same organization. Cross-organization offering IDs return not-found from detail reads rather than disclosing that another organization's offering exists.

## Provider stock workspace reads

The food and beverage stock workspace uses separate organization-scoped read endpoints. Each route requires an authenticated user with an active OWNER or ADMIN membership in the requested organization.

| Method | Route                                                                                                      | Purpose                                                                             |
| ------ | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| GET    | /api/v1/vybe/inventory/locations?organizationId=:id&limit=50&cursor=:id                                    | List fulfilment locations, optionally filtered by ACTIVE or PAUSED                  |
| GET    | /api/v1/vybe/inventory/variants?organizationId=:id&limit=50&cursor=:id                                     | List sellable variants, latest immutable price version and per-location balances    |
| GET    | /api/v1/vybe/inventory/stock-movements?organizationId=:id&variantId=:id&locationId=:id&limit=50&cursor=:id | Read append-only stock movement history with optional variant/location/type filters |
| GET    | /api/v1/vybe/inventory/stock?organizationId=:id                                                            | Read current organization-scoped stock balances                                     |

All list endpoints are cursor-paginated with a maximum page size of 100. Cursors must belong to the same organization and active filters; an invalid or out-of-scope cursor is rejected rather than silently changing the page boundary.

Variant responses expose the current commercial version and serialize amountMinor as a decimal string. Stock balances include on-hand, quarantined, held and committed quantities. Movement history exposes the movement type, quantity, reason, actor ID and timestamp; it does not expose internal idempotency keys or private evidence references.

These reads are not write permissions. Location and variant pause/resume are separate authenticated PATCH operations:

- PATCH /api/v1/vybe/inventory/locations/:locationId/status
- PATCH /api/v1/vybe/inventory/variants/:variantId/status

Each body requires organizationId, target status ACTIVE or PAUSED, expectedLifecycleVersion from the latest read, and a required audit reason (15–1000 characters). Location and variant read DTOs include lifecycleVersion; clients must send that exact value. A stale version is rejected with a conflict. Repeating the same target state is a no-op and does not duplicate audit/outbox events. Pausing blocks new quotes and reservations but does not cancel existing holds; existing holds may be released or expire normally. Physical stock corrections remain possible while paused. ARCHIVED variants are terminal and cannot be resumed.

The provider inventory UI, private evidence management, Commerce commitment, provider fulfilment and Payments remain separate work.

## Invariants

- Owner/admin authorization is checked server-side on every organization-scoped read.
- Application evidence storage references remain private.
- Historical application approval is not a substitute for current approval state.
- Expired approvals are reported accurately without mutating records during GET requests.
- Managed offering detail is organization-scoped and never falls back to public catalogue reads.
- Draft media comes from the draft version's relational MediaAttachment records; inactive assets are excluded.
- Published versions remain immutable and separate from the editable draft. When the first new draft is created from a published version, active published media attachments are copied to the draft; inactive assets are not copied.
- These read APIs do not create inventory, holds, bookings, orders or payment state.

**Merges:** [PR #60](https://github.com/Olexxee/Events/pull/60), merge commit 8c914949b4a12a2d3d2abccf1c6471225c83564d; [PR #61](https://github.com/Olexxee/Events/pull/61), merge commit 8e2a6c142745ec527357f47bcb2be1dac622c799.

## Category activation read

The public category activation endpoint returns all six category identifiers with only:

- category;
- isActive;
- activatedAt.

Categories without an activation record are returned as inactive. The response deliberately excludes the internal launch checklist, evidence references, activation reason and actor. Provider approval does not imply that the platform has activated the category for public publication.
