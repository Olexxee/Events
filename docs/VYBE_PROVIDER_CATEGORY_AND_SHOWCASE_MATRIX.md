# Vybe Provider Category Taxonomy and Showcase Matrix — Phase 1

**Status:** Phase 1 taxonomy design baseline, 2026-12-12.  
**Depends on:** `PLATFORM_IDENTITY_AND_DOMAIN_OWNERSHIP_ARCHITECTURE.md` and `PLATFORM_RELEVANT_PROVIDER_VERIFICATION_POLICY.md`.  
**Scope:** Provider application category selection, service descriptions, customer-facing Showcase content and narrowly scoped operational review. This document does not authorize a production schema migration or enable regulated categories.

## 1. Design rules

1. A provider may request one to three categories in one grouped application.
2. Approval is independent per requested category.
3. The authenticated applicant applies to an independent Provider Entity; an Organizer Organization is not a prerequisite.
4. The applicant selects controlled category/subcategory values. Free text describes the offering; it does not define the taxonomy.
5. Every application explains what is offered, how it is fulfilled, where it is available and the provider's relevant capacity.
6. Provider Showcase is the primary customer-facing presentation of work. It is not a compliance document repository.
7. No government ID, NIN, passport, date of birth or residential address is required by default.
8. Do not require social media participation. Website and social links are optional portfolio channels.
9. A category-specific permit or operational document may be requested only after the requirement is defined for the category and jurisdiction and approved for use.
10. Subscription tier never changes category eligibility or review outcomes.

## 2. Existing top-level category baseline

The current backend enum contains these six top-level values. Preserve them as the migration baseline; do not silently rename or remove them while the new taxonomy is designed.

| Stable category key | Customer-facing label        | Phase 1 scope                                                                                             |
| ------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| `ACCOMMODATION`     | Stays & Accommodation        | Rooms, suites, apartments, hotels and other bookable stays                                                |
| `DINING`            | Food & Dining                | Food, meals, catering and dining experiences                                                              |
| `DRINKS`            | Drinks & Beverage            | Non-alcoholic and alcoholic beverage offerings, subject to separate eligibility rules where applicable    |
| `TABLES_LOUNGES`    | Tables & Lounges             | Table, lounge and seating reservations or packages                                                        |
| `VIP_EXPERIENCES`   | VIP Experiences              | Premium access, curated experiences and hosted packages                                                   |
| `OTHER_SERVICES`    | Other Experiences & Services | Exception path for offerings not yet represented by an approved category; manual taxonomy review required |

Labels are presentation strings. Persist stable keys/IDs and versioned taxonomy records; do not use display labels as database identifiers.

## 3. Category application and Showcase matrix

The following are initial service groupings to validate against current inventory and booking behavior. They are taxonomy candidates, not permission to expose every item immediately.

| Category                     | Candidate subcategories / offering types                                        | What applicant must describe                                                                       | Useful Showcase content                                               |
| ---------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Stays & Accommodation        | Hotel room, suite, apartment, short stay, villa/retreat                         | Type of stay, facilities, unit count/capacity, check-in constraints, service area and fulfilment   | Property exterior/interior, rooms, bathrooms, amenities, common areas |
| Food & Dining                | Restaurant dining, private dining, catering, meal packages, chef-led experience | Cuisine/service style, menu or package, guest capacity, preparation/fulfilment model, service area | Dishes, menus, dining space, setup, past service examples             |
| Drinks & Beverage            | Soft drinks, beverage packages, bar service, hosted drinks experience           | Beverage types, service format, capacity, fulfilment and whether alcohol is involved               | Beverage presentation, menu, bar setup, service examples              |
| Tables & Lounges             | Table reservation, lounge seating, booth/package, group seating                 | Seating type, capacity, booking duration, included items, availability and venue/service area      | Seating areas, table setup, views, package inclusions                 |
| VIP Experiences              | VIP access, curated event package, hosted experience, premium add-on            | What is included, access conditions, capacity, delivery partner(s), timing and exclusions          | Experience highlights, setup, included amenities, past examples       |
| Other Experiences & Services | No open-ended subcategory by default                                            | Exact service, why existing categories do not fit, fulfilment and customer outcome                 | Relevant work samples; manual category mapping before activation      |

### 3.1 Common required application fields

For each selected category:

- Category key and approved subcategory key.
- Provider's specific service/offering name.
- Plain-language description of what the customer receives.
- Fulfilment method (at provider venue, customer location, event venue, digital or other approved mode).
- Service area / operating location.
- Capacity or inventory basis appropriate to the offering.
- Availability, lead time, duration or booking constraints where relevant.
- Indicative price or pricing basis when it can be stated accurately.
- Provider Showcase media and/or portfolio links (optional, but strongly encouraged).
- Applicant attestation that they are authorized to offer the service and that supplied content is theirs to use.

Do not collect fields that do not apply to a category. Use category-specific conditional fields rather than a universal form full of irrelevant questions.

### 3.2 Category-specific fields

- **Stays & Accommodation:** unit type, number of units, guest capacity, amenities, check-in/check-out rules and availability source.
- **Food & Dining:** service mode, menu/package, guest capacity, dietary/allergen information workflow and preparation/fulfilment model.
- **Drinks & Beverage:** beverage type, service mode, alcohol flag, age/access controls where applicable, package contents and capacity.
- **Tables & Lounges:** seating type, seats per booking, booking duration, minimum spend/inclusions if applicable, time slots and venue.
- **VIP Experiences:** package inclusions/exclusions, access requirements, time window, capacity, fulfilment partner and cancellation constraints.
- **Other Experiences & Services:** manually defined fields for the approved service; never use a generic unbounded JSON payload as the permanent contract.

## 4. Evidence and verification matrix

The default proof-of-work mechanism is Provider Showcase. Restricted verification records are exceptional and must be justified.

| Category                     | Default review material                                                                            | Restricted documents                                                                                              |
| ---------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Stays & Accommodation        | Property/facility Showcase, room/unit details, operating location and availability/capacity claims | Only a specific operating approval or document where a confirmed jurisdictional requirement applies               |
| Food & Dining                | Food/menu Showcase, service model, preparation/fulfilment details and capacity                     | Only a specific food premises, hygiene or operating requirement after jurisdictional validation                   |
| Drinks & Beverage            | Beverage Showcase, package details, service model; identify whether alcohol is included            | Alcohol-related licence/permit or responsible-service control only where legally required for the actual activity |
| Tables & Lounges             | Seating/venue Showcase, capacity, booking rules and package inclusions                             | Only a specific venue/operating requirement where applicable                                                      |
| VIP Experiences              | Showcase of the experience, inclusions, access method and fulfilment partner context               | Only documents required for a regulated component of the experience                                               |
| Other Experiences & Services | Relevant portfolio/work samples and manually reviewed service description                          | Defined case-by-case before the category is offered; no default document request                                  |

This matrix is deliberately not a legal determination. Before a restricted document becomes mandatory, record:

- Exact activity and subcategory it applies to.
- Jurisdiction (country/state/local authority as relevant).
- Legal or operational basis and source.
- Who must hold the document (Provider Entity, venue, fulfilment partner or responsible individual).
- What minimum data must be checked and retained.
- Reviewer role and verification method.
- Expiry/revalidation behavior.
- Retention, deletion and access policy.

If these details are not defined, the requirement is not ready to be enforced in the product.

## 5. Provider Showcase rules

### 5.1 Upload and presentation

- Support images and video through the existing centralized media processing pipeline.
- Provider Entity is the media owner; do not require an Organizer Organization to upload.
- Support draft, published, unpublished and removed states.
- Let providers choose a cover image, gallery order, captions and category/service association.
- A provider may reuse an asset across its own offerings where authorized.
- Public delivery occurs only after an explicit publish action and moderation/safety checks.
- Social and website links are optional and should be stored as normalized, validated URLs with a provider-supplied label and explanation.

### 5.2 Permission model

Keep consent independent:

- Profile/marketplace display of selected assets.
- Optional platform promotional reuse.
- Separate agreement for third-party use; none by default.

Record consent purpose/version, actor, timestamp and relevant asset/scope. Allow withdrawal and takedown. Do not imply that withdrawal can recall already distributed or cached media.

### 5.3 Review guidance

Reviewers should assess:

- Relevance to the selected category and offering.
- Whether the media appears to depict the claimed product, venue, service or experience.
- Whether the applicant has plausibly established rights/authority to offer it.
- Whether any identifiable people or third-party material create permission concerns.
- Whether the content is misleading, unsafe, prohibited or materially inconsistent with the application.

Do not score providers by follower count, views or popularity. Do not require applicants to disclose social account credentials or private content.

## 6. `OTHER_SERVICES` governance

`OTHER_SERVICES` must not become a loophole that bypasses category review.

- Applicant explains why no existing category fits.
- Reviewer maps the proposal to an existing category where appropriate.
- A genuinely new service family requires product approval, a defined subcategory, customer-facing label, booking/fulfilment model and evidence requirements before activation.
- Until mapped and approved, the provider cannot publish or accept bookings for that service.

## 7. Taxonomy versioning and lifecycle

Each category/subcategory should have:

- Stable ID/key and customer-facing label.
- Description and inclusion/exclusion rules.
- Status: draft, active, deprecated or retired.
- Version/effective dates.
- Required and optional application fields.
- Showcase guidance.
- Evidence requirements by jurisdiction, if any.
- Supported booking/fulfilment model.
- Change history.

Applications should retain the taxonomy version and category requirement version used at submission. Later edits must not silently rewrite pending applications or revoke existing category approval. Material changes require an explicit migration/re-review policy.

## 8. Implementation gates

Before coding the application contract:

1. Cross-check candidate subcategories against existing Vybe inventory, variant, quote and booking models.
2. Confirm that every category maps to a viable fulfilment and booking model.
3. Finalize category-specific required/optional fields.
4. Validate any proposed restricted document requirements by jurisdiction; default is none.
5. Define Provider Entity-owned media records and consent history.
6. Define application/category review states and audit events.

Before frontend work:

- Publish the taxonomy as a server-owned read API.
- The frontend must render fields from the approved taxonomy contract, not hard-code category logic independently.
- Validate category IDs, field constraints and evidence requirements on the server.
- Test attempts to submit unapproved categories, mismatched media ownership, unauthorized publication and consent bypass.

## 9. Explicit non-goals

This phase does not:

- Collect universal personal KYC documents.
- Verify social media popularity.
- Grant provider approval because a provider pays.
- Automatically approve all categories when one category is approved.
- Enable all proposed subcategories without a booking/fulfilment audit.
- Add provider staff, staff invitations or delegated accounts.
- Give Organizer entities control over Provider Showcase assets.
- Grant the platform unlimited promotional rights over uploaded content.

## 10. Backend compatibility clarification

The compatibility audit in [docs/VYBE_CATEGORY_INVENTORY_BOOKING_COMPATIBILITY_AUDIT.md](VYBE_CATEGORY_INVENTORY_BOOKING_COMPATIBILITY_AUDIT.md) is authoritative when interpreting these taxonomy candidates.

Do not read the candidate subcategories above as a statement that all of them are currently supported by the backend. Current category keys are legacy top-level enums. Actual readiness differs:

| Category                     | Supported initial operational path                                                                             | Explicit limitation                                                                                                |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Stays & Accommodation        | Dedicated property/room-category/night-allocation engine                                                       | Separate room-night booking conversion is required before Commerce; do not route through generic booking converter |
| Food & Dining                | Quantity pool and time-slot capacity; stock variants also support DINING                                       | Restaurant reservations, prepared stock and catering require distinct subcategory/fulfilment rules                 |
| Drinks & Beverage            | Physical stock variants, immutable price versions, quotes and stock reservations for non-age-restricted drinks | Age-restricted/alcohol service is not supported by the current stock quote/reservation workflow                    |
| Tables & Lounges             | Time-slot capacity and exclusive-resource reservations                                                         | A source-specific immutable price quote is still required for Commerce                                             |
| VIP Experiences              | Generic capacity/quantity paths                                                                                | No dedicated VIP entitlement/admission model; Ticketing remains the owner of admission rights                      |
| Other Experiences & Services | Generic capacity/quantity paths with exception launch gate                                                     | Not an open-ended category; keep unavailable until each service is explicitly mapped and approved                  |

The current provider application still requires an Organizer Organization and does not collect the proposed structured service/subcategory/Showcase contract. The current media system is Organization-owned. These are architectural blockers, not frontend-only gaps.

The current offering schema also has no controlled subcategory ID or taxonomy version. Category-specific attribute strings are not a substitute for a controlled taxonomy. Keep candidate subcategories provisional until their inventory, price, booking, cancellation and fulfilment contracts are approved.
