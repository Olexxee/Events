# Vybe Provider Entity — Application & Portfolio Implementation Plan

## Objective

Complete the Provider Entity onboarding and category application lifecycle, with a Provider Media & Portfolio workflow that collects useful provider photographs for review and potential public presentation.

Do not introduce a new "private evidence" concept for Provider Entity onboarding. Existing Organization-owned applications and their legacy evidence workflow must remain operational and retain their current authorization semantics.

## Verified current-state architecture

1. `VybeProviderApplication` already supports exactly one owner through nullable `organizationId` and `providerEntityId` fields and the existing database ownership constraint.
2. `VybeProviderEntity` already owns a `VybeProviderProfile`, applications, and media assets.
3. `MediaAsset` already has nullable `providerEntityId`, a Provider Entity relation, and an index on entity/status/created time. Do not add this field or relation again.
4. The current generic media upload and attachment services still require Organization ownership and Organization OWNER/ADMIN authority. The schema is ahead of the media service authorization implementation.
5. The current `MediaAttachment` targets are EVENT, VYBE_OFFERING_VERSION, and ORGANIZATION. It does not yet support Provider Entity portfolio content.
6. Existing `VybeProviderEvidence` is tied to an application and is used by the Organization-owned private-evidence workflow. Do not repurpose it as the Provider Entity portfolio model.
7. The current Provider Entity draft, authority helper, and profile/application schema are already present.
8. Existing Organization-owned application, evidence, review, approval, and download paths must continue to work.

## Locked product and architecture decisions

### Separate three decisions

- **Service application decision:** whether the Provider Entity may operate a requested Vybe category.
- **Media moderation decision:** whether a submitted portfolio item is acceptable for use.
- **Publication decision:** whether an approved portfolio item may be displayed publicly.

These are independent state machines. An application can be approved while some portfolio items remain under moderation. A media item can be approved but remain unpublished. Publication must never be inferred from upload or service approval.

### Provider Media & Portfolio

- Collect provider photographs that can help platform reviewers understand the service and can potentially be used in public provider presentation.
- Initial portfolio upload scope is IMAGE only. Use supported image formats from the existing media policy; do not add video or document uploads in this slice.
- Portfolio media belongs to a Provider Entity, not to an Organization or merely to the uploader's User account.
- Every upload and mutation must resolve the current accountable Provider Entity controller from the authenticated principal. Never accept controller, owner, organization, or entity ownership identity from the request body.
- Require an explicit rights-and-permission attestation before accepting an item for possible public use. Record the attesting user and timestamp. Do not imply that uploading a photograph automatically grants publication rights.
- Support optional category association and a provider caption/description. Do not make portfolio content a prerequisite for application approval.
- Keep submitted content separate from existing public media attachments and existing `VybeProviderEvidence`.

### Moderation and publication states

Use separate fields or enums for the independent workflows; do not overload `MediaAsset.status`, which describes storage/upload lifecycle.

Suggested portfolio moderation lifecycle:

- `PENDING_REVIEW`
- `APPROVED`
- `REJECTED`
- `WITHDRAWN`

Suggested publication lifecycle:

- `UNPUBLISHED`
- `PUBLISHED`
- `UNPUBLISHED_BY_PROVIDER`
- `TAKEN_DOWN`

Only an approved item with valid rights attestation may be published. Publication should additionally require explicit provider authorization and an eligible Provider Entity/category state. Reviewers must be able to approve or reject media independently of application decisions. Every moderation and publication action must be audited.

### Public delivery

- Keep original uploads in authenticated Cloudinary storage.
- Do not expose raw Cloudinary URLs, storage identifiers, or unrestricted delivery URLs in upload responses.
- Public display must go through an intentional, controlled delivery path that checks publication state and asset state. A direct signed URL that remains usable after takedown is not sufficient as the only publication control.
- Apply safe image format, size, metadata, and malware/content validation consistent with the existing media infrastructure.
- Public portfolio queries must return only published, approved, active items for eligible entities/categories.

### Legacy Organization compatibility

- Do not remove or rename the existing Organization private-evidence endpoints, purpose, access scope, evidence table, download path, or authorization rules as part of this change.
- Provider Entity applications use Provider Media & Portfolio; they do not require private-evidence uploads.
- Organization-owned applications continue using their current private-evidence flow until a separate, explicitly scoped migration is approved.
- Do not silently convert existing Organization evidence into public portfolio media.

## Required Provider Entity application contract

### Submission

- Route: `POST /vybe/provider-entities/:providerEntityId/applications`.
- Resolve authority from the authenticated User against the Provider Entity record.
- Require an active, verified account.
- Permit submission only in allowed entity states; reject suspended and closed entities.
- Preserve existing category enum, terms version, supply-authority attestation, location rules, and audit/outbox conventions.
- Allow multiple selected categories to be submitted atomically as one group.
- Enforce one open application per Provider Entity/category in transaction logic and a database partial unique index.
- Reject categories already approved, suspended, or revoked for the same Provider Entity profile, subject to the existing category re-application policy.
- Transition DRAFT to SUBMITTED atomically with first successful submission. Never downgrade an ACTIVE entity when applying for another category.
- Do not require portfolio items to be published, or even present, for submission unless a specific category requirement is documented and approved separately.

### Applicant reads and follow-up

- Add Provider Entity-scoped application reads and verify current controller authority on every request.
- Additional information can be submitted only for NEEDS_INFORMATION applications and only by the current accountable controller.
- Preserve existing Organization resubmission and evidence semantics without leaking them into Provider Entity paths.

### Review and approval

- Retain `platform:vybe:providers:review`.
- Prevent applicant self-review. For Provider Entity applications, also reject the accountable controller as reviewer.
- Apply independent Organization reviewer rules only to Organization-owned applications.
- On approval, upsert `VybeProviderProfile` by `providerEntityId`, create the category approval, and transition SUBMITTED to ACTIVE without changing an already ACTIVE entity.
- Category suspension/revocation remains category-scoped; entity suspension/closure remains entity-wide.
- Audit and outbox payloads must identify owner type and owner ID. Preserve existing Organization event payload compatibility.
- Inspect all event consumers before changing payload shapes.

## Implementation sequence

1. **Media architecture and schema**
   - Add explicit Provider Entity portfolio record(s), moderation state, publication state, rights attestation, and audit semantics.
   - Add Provider Entity portfolio relation(s) without repurposing `VybeProviderEvidence` or `MediaAttachment` in ways that weaken their existing constraints.
   - Add migration and matching Prisma schema changes.
2. **Provider Entity media upload**
   - Extend the existing media pipeline to accept Provider Entity ownership, IMAGE-only portfolio purpose, and current-controller authorization.
   - Keep Organization upload behavior unchanged.
   - Use existing authenticated Cloudinary storage and verify remote metadata before activation.
   - Enforce upload limits, safe formats, malware/content checks, expiry, cleanup, and idempotent failure handling.
3. **Portfolio management and moderation**
   - Add entity-scoped list, edit metadata, withdraw, moderation, publish, unpublish, and takedown operations.
   - Enforce controller authority on provider mutations and platform permission on moderation/publication actions.
   - Build public delivery and public listing that expose only eligible published assets.
4. **Provider Entity category application**
   - Add atomic multi-category submission, duplicate protection, entity transition, audit, and outbox.
   - Portfolio media may support review but must not be conflated with application approval.
5. **Applicant reads and follow-up**
   - Add entity-scoped reads and NEEDS_INFORMATION follow-up.
6. **Platform review and approval**
   - Extend existing review and approval logic to handle Provider Entity ownership while preserving Organization behavior.
7. **Integration and regression tests**
   - Cross-entity media isolation and wrong-controller denial.
   - Upload rejection, malware/invalid format, remote metadata mismatch, expiry and cleanup.
   - Rights attestation required; upload does not imply publication.
   - Moderation and publication independent of category approval.
   - Takedown stops public delivery.
   - Cross-category portfolio behavior and entity suspension behavior.
   - Duplicate/open application race protection.
   - Reviewer conflicts and Provider Profile/category approval creation.
   - Existing Organization upload, evidence, review, approval, and download regression tests.

## Non-goals

- Subscription plans and billing.
- Staffing, extra representatives, joint ownership, or delegated access.
- Personal government-ID KYC by default.
- Payment processing.
- Organizer Organization creation or membership changes.
- Automatic public publication on upload or category approval.
- Production migration execution, data backfill, or deployment without explicit authorization.

## Delivery and validation

- Continue on `feat/vybe-provider-entity-application-flow`.
- Use GitHub commits and GitHub Actions as the validation workflow.
- Run the repository's actual formatter and full CI through GitHub Actions.
- Do not open a docs-only PR. Open one implementation PR when the end-to-end feature is ready.
- Do not merge unless the latest PR-head checks are green.
