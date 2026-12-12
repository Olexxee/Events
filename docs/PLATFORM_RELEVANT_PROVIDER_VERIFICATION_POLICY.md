# Platform-Relevant Provider Verification Policy

**Status:** Locked Phase 1 product policy, 2026-12-12.  
**Authority:** Supplements `PLATFORM_IDENTITY_AND_DOMAIN_OWNERSHIP_ARCHITECTURE.md`; this document is authoritative for the Phase 1 provider application and verification evidence boundary.  
**Scope:** Vybe Provider onboarding, category approval, operational capability review and evidence handling. This is not a general personal-identity KYC policy.

## 1. Executive decision

Phase 1 will verify whether an applicant is credible and operationally suitable to provide the services they list on the platform. It will **not** collect government identity documents or personal identity attributes as a default onboarding requirement.

The application is built around:
- What the applicant intends to offer.
- Which controlled service categories and subcategories they want approved for.
- Where and how they can fulfil those services.
- What relevant work they have already completed.
- What public portfolio or social evidence supports their claims.
- Any category-specific operational or regulatory evidence required for the requested activity.

A social link is supporting evidence, not proof of identity, ownership, quality or legal compliance by itself.

## 2. Explicit Phase 1 exclusions

Do not require or collect by default:
- Government-issued identity document images or numbers.
- National identity numbers or passport details.
- Date of birth.
- Home/residential address.
- Personal financial information.
- Biometric data.
- Personal contacts or unrelated personal history.

Do not add a broad "upload your ID" field as a fallback when an application is difficult to review.

If a category or jurisdiction legally requires a specific licence, permit, age control or responsible-person check, define that requirement narrowly for that category and jurisdiction. Do not turn a category-specific obligation into universal personal KYC. Any future collection of identity documents requires a separate privacy, legal, retention and security decision before implementation.

## 3. Application data contract

### 3.1 Applicant and provider context

Capture only what is needed to operate and review the provider application:
- Authenticated `userId` from the session; never accept it as applicant identity from the request body.
- Provider ownership type: individual-owned or business-owned.
- Provider/public trading name.
- Short provider description and relevant experience.
- Business name where the applicant is applying on behalf of a business.
- Designated accountable representative relationship for business-owned providers.
- Platform contact channel(s) needed for customer/service operations; keep private contact data private and do not expose it as public profile data by default.
- Service area and proposed operating locations. A service location is not a residential-address collection field.

The platform account remains the login identity. Do not create a second account or ask for a separate Organizer/Vybe login.

### 3.2 Categories and proposed services

A single grouped application may request **one to three categories**. Category approvals remain independent.

For each requested category, collect:
- Controlled category and subcategory IDs from the platform taxonomy.
- Specific services/products/experiences the provider intends to offer.
- Description of the service and fulfilment method.
- Service area or operating location(s).
- Operational capacity appropriate to the category (for example, number of units, rooms, seats, sessions or service slots).
- Availability/lead-time constraints where relevant.
- Indicative price range or pricing basis where useful to customers and review.
- Category-specific equipment, facilities, supply or fulfilment capability where relevant.

Do not use free-text category names as the canonical category value. The server validates category IDs against the active taxonomy and rejects duplicate or unsupported selections.

### 3.3 Portfolio and proof of work

Allow applicants to provide:
- Public portfolio, website or business-page URLs.
- TikTok, Instagram, YouTube or other relevant public social profile URLs.
- Links to specific examples of completed work.
- A short explanation of what each link demonstrates.
- Optional platform-hosted images/videos/documents showing relevant work.
- Optional references or past-client/event examples where appropriate and safe to disclose.

Evidence must be relevant to the requested category. An applicant offering catering should show catering work; a DJ should show performances or mixes; an accommodation provider should show the property and the facilities being offered.

A social URL alone is not a verification result. Reviewers must record whether the link is reachable, relevant, appears controlled by or associated with the applicant/business, and supports the claimed capability. Do not assume that follower count, views or a blue check proves service quality or legitimacy.

Where ownership of a social account matters, Phase 1 may use a manual challenge (for example, a temporary code in a profile bio) or a supported platform authorization flow. Do not scrape private content, request passwords, or treat a pasted URL as ownership proof.

### 3.4 Category-specific evidence

The taxonomy must define evidence requirements per category/subcategory and jurisdiction. Examples may include:
- Food preparation: relevant premises/food-safety or hygiene evidence where legally required.
- Alcohol service: applicable licence and responsible-service controls before the category can be activated.
- Accommodation: property/facility evidence and any locally required operating approval.
- Transport or regulated activities: applicable permits/insurance where legally required.
- General creative/event services: portfolio and relevant work samples may be sufficient.

These are examples, not a blanket list of required uploads. The product owner must approve the actual evidence matrix before a category is enabled. If a requirement is not legally or operationally necessary, do not collect it "just in case."

## 4. Review model and statuses

Keep provider identity/application review separate from category approval and operational readiness.

Recommended application lifecycle:
- `DRAFT`
- `SUBMITTED`
- `UNDER_REVIEW`
- `ACTION_REQUIRED`
- `APPROVED`
- `REJECTED`
- `WITHDRAWN`

Each requested category has its own review outcome:
- `PENDING`
- `APPROVED`
- `ACTION_REQUIRED`
- `REJECTED`
- `SUSPENDED`

A provider may operate only categories that are approved and whose operational readiness checks pass. Approval of one category must not approve another category automatically.

Reviewer decisions must record:
- Reviewer user ID.
- Decision and reason code.
- Applicant-facing explanation.
- Evidence references considered.
- Created/updated timestamps.
- Previous status and resulting status.
- Re-review, appeal or resubmission relationship where applicable.

Do not overwrite prior decisions. Preserve an append-only review history.

## 5. Evidence integrity, privacy and security

- Store uploaded evidence as private assets; public profile media and private review evidence are separate asset classes.
- Enforce file type/size limits, content inspection/malware scanning, ownership checks and rate limits.
- Store URLs as validated URLs with safe schemes; block script/data/file schemes and unsafe redirects.
- Treat external links as untrusted. Reviewers should not be forced to authenticate to third-party accounts or download unknown files.
- Record evidence provenance, uploader, target provider/application/category, upload time, scan status and review references.
- Do not expose private evidence through public provider endpoints, search, Connect or customer booking responses.
- Use short-lived, authorized retrieval for private evidence and audit every access.
- Define retention, deletion, withdrawal and legal-hold rules before production rollout.
- Do not retain copies of social media content when a URL and review outcome are sufficient.
- Do not request social account passwords, session cookies, one-time codes or private messages.

## 6. Subscription and billing boundary

Verification is not a paid feature and payment cannot purchase approval.

- Free providers may apply for and operate every approved category within the agreed Free limits.
- Paid plans may increase commercial limits or visibility only after the provider and relevant category are approved.
- A subscription never bypasses review, regulatory evidence, moderation, suspension or operational-readiness checks.
- Billing payer, Provider Entity owner, applicant and accountable representative remain distinct concepts.
- A failed payment may change commercial entitlements; it must not rewrite verification history.
- A provider suspension must not be silently reversed by renewal or upgrade.

## 7. Data model implications

Before implementation, model application data and evidence in typed, entity-scoped records rather than a large unvalidated JSON blob.

Expected concepts (names are provisional):
- ProviderApplication.
- ProviderApplicationCategory.
- ProviderOfferingProposal.
- ProviderServiceArea / proposed operating location.
- ProviderPortfolioLink.
- ProviderEvidenceAsset.
- ProviderReview and ProviderCategoryReview.
- CategoryEvidenceRequirement (versioned by category/subcategory and jurisdiction).

The authenticated user is derived from the session. Provider ownership and representative authority are checked against the independent Provider Entity model. Do not keep `organizationId` as the authorization root for provider applications.

The category taxonomy and evidence requirement versions used at submission must be snapshotted or referenced immutably so later taxonomy edits do not silently change an in-flight application.

## 8. Acceptance criteria

- An applicant can apply without an Organizer Organization.
- One application can request one to three supported categories.
- Each category is reviewed and approved independently.
- The application captures proposed services, fulfilment, operating area/capacity and relevant proof of work.
- Public portfolio/social links are optional evidence channels, not mandatory social-media participation.
- Reviewers can record relevance and control/association checks without treating popularity metrics as proof.
- Category-specific evidence requirements are explicit and jurisdiction-aware.
- No default government ID, NIN, passport, DOB or residential-address collection exists in the Phase 1 flow.
- Private evidence cannot be read by another provider, an organizer, a customer or an unauthorised reviewer.
- Subscription/payment status cannot grant provider or category approval.
- Every review decision and evidence access is auditable.
- Frontend forms are built only after the backend contract, taxonomy and authorization rules are approved.

## 9. Implementation sequence

1. Complete the read-only security and endpoint baseline; verify current application and evidence routes.
2. Finalize the controlled category/subcategory taxonomy and per-category evidence matrix.
3. Define provider application, category review, portfolio-link and evidence contracts.
4. Implement independent Provider Entity ownership and applicant authorization.
5. Implement application submission, draft/update, review history and category-specific decisions.
6. Add private evidence and safe external-link handling with tests and audit.
7. Integrate the standalone Vybe application frontend.
8. Integrate subscription entitlements only after approval and ownership boundaries are enforced.

No production migration, personal-document collection, payment activation or automatic provider approval is authorized by this policy.
