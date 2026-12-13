# Vybe Category, Inventory and Booking Compatibility Audit

**Status:** Read-only implementation audit, 2026-12-12.  
**Audited baseline:** Backend `main` as fetched on 2026-12-12.  
**Purpose:** Establish which current Vybe category concepts map to existing offering, inventory, reservation and booking engines before designing provider application schemas or adding subcategories.  
**Scope boundary:** No code, schema, migration, production data or runtime behavior changed by this audit.

## 1. Executive finding

Vybe is not backed by one generic inventory engine. The current backend contains five distinct operational patterns:

1. Offering-level quantity-pool inventory.
2. Physical stock by sellable variant and fulfilment location.
3. Time-slot capacity inventory.
4. Exclusive-resource time-slot inventory.
5. Accommodation room-night allocation and holds.

The six existing top-level categories do not map one-to-one to these engines. Some categories have dedicated operational structures; others use generic capacity/quantity paths. A category being present in a TypeScript enum or application form does not prove that its complete commercial and fulfilment journey is ready.

**Critical architecture constraint:** all current provider, offering, inventory, location, booking and media ownership is still rooted in Organizer Organization / `organizationId`. The approved independent Provider Entity model is not implemented. Do not begin provider-facing implementation or migration by simply replacing the frontend form.

## 2. Existing application and offering contract

### 2.1 Provider application today

The current `VybeProviderApplication`:

- Requires `organizationId`.
- Stores `applicantUserId`, one top-level `VybeCategory`, service description, supply-authority statement/attestation, terms version and acceptance time.
- Supports grouped applications through `applicationGroupId`; submission accepts one to three distinct categories.
- Stores one to ten city/state/country locations per category.
- Supports optional private evidence records.
- Has category-specific approval records linked to the provider profile and application.

The API currently requires `organizationId` in both single and grouped request bodies. Submission checks active verified account plus Organization OWNER/ADMIN authority. Provider profile lookup and duplicate-application checks are Organization-scoped.

**Not present in the application contract:** controlled subcategory IDs, structured offering proposals, service/fulfilment modes, capacity fields, availability, price basis, portfolio URLs, social links, Provider Showcase gallery selection or promotional consent.

### 2.2 Offering today

Offerings are separate from applications and are created as drafts after category approval. The current offering content is a strict discriminated union keyed by the same six top-level categories. It contains:

- Title and description.
- Category-specific attributes.
- Location and optional event association.
- Inclusions/exclusions.
- NGN price and pricing unit.
- Cancellation terms/policy and fulfilment terms.

The offering content is stored as versioned JSON. Published versions are immutable snapshots. Publication requires:

- An active provider approval for the offering category.
- The category's staged launch activation.
- Category-specific supply readiness.

The current content validator explicitly rejects media references (`mediaRefs.max(0)`). Media is attached through separate `MediaAttachment` records. The content schema is therefore not the place to embed Showcase asset IDs.

There is no first-class subcategory taxonomy/version table in the current schema. The category-specific attributes are structured, but their type names (e.g. `propertyType`, `experienceType`, `resourceType`) are free-text strings rather than controlled subcategory identifiers.

## 3. Current category-to-engine compatibility

| Existing category | Current operational engine(s)                                                                                                         | What is genuinely represented                                                                                                                                                                                                    | Compatibility assessment                                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ACCOMMODATION`   | Dedicated property → room category → dated allocation → room-night hold                                                               | Property, room type, occupancy, physical unit count, provider-evidenced capacity, nightly allocations, per-night availability, check-in/check-out, cutoff and multi-night holds                                                  | Dedicated operational model exists. Commerce booking conversion is not implemented for it. Keep separate from generic time-slot/quantity holds.                                                                    |
| `DINING`          | Quantity pool and time-slot capacity; stock variants also permit DINING                                                               | Dining offering attributes include cuisine, service periods, party-size limits and reservation duration. Readiness accepts future service capacity or prepared quantity. Sellable stock variants can also be created for DINING. | Multiple fulfilment patterns exist, but they represent different subtypes. Do not force restaurant table reservations, prepared meal quantities and catering packages into one inventory contract.                 |
| `DRINKS`          | Physical stock by variant/location, quote and stock reservation; generic time-slot path is technically possible only where configured | Package type, quantity, service window and ageRestricted flag. Stock quote and reservation path explicitly rejects age-restricted drinks unless `ageRestricted === false`.                                                       | Non-age-restricted stock workflow exists. Alcohol/age-restricted service is explicitly unsupported by this stock path. Do not infer support from the DRINKS enum.                                                  |
| `TABLES_LOUNGES`  | Time-slot capacity or exclusive-resource reservation                                                                                  | Resource type, occupancy range and duration; occurrence timezone, service window, pre/post buffers; capacity holds or exclusive resource occupancy                                                                               | Strong fit for reservable tables, booths, rooms or lounge resources. Pricing quote is not first-class on the hold path; a trusted quote adapter is required before Commerce fulfilment.                            |
| `VIP_EXPERIENCES` | Generic future capacity or quantity-pool readiness; booking converter supports those source types                                     | Experience type, capacity and eligibility description; launch gate explicitly requires inclusions/exclusions, eligibility controls and separation from Ticketing admission                                                       | Partially represented. No dedicated VIP entitlement/admission model. Use only for a clearly defined service/package layered on a separately valid booking source; do not duplicate or replace Ticketing admission. |
| `OTHER_SERVICES`  | Generic future capacity or quantity-pool readiness                                                                                    | Service type, claimed scarce resource and fulfilment evidence; launch gate requires an exception process                                                                                                                         | Not a general service marketplace. Keep closed behind manual product review until a specific service has a defined inventory, pricing, booking and fulfilment contract.                                            |

### 3.1 Category activation is an additional gate

All six categories have explicit launch checklists in `vybe-catalogue.db.ts`. Offering publication checks category activation and supply readiness. Time-slot setup and customer availability/hold operations also re-check provider category approval and category activation.

The required launch checks include:

- Accommodation: secured room-category allocation, nightly capacity/concurrency, occupancy/check-in/out, overbooking/reaccommodation, pricing/terms, support and safety/licensing/privacy.
- Dining: secured table or prepared quantity, service-period capacity, party size/turnaround, pricing/terms, support and food safety/privacy.
- Drinks: secured quantity, service window, responsible service, pricing/terms, support and age/licensing/safety.
- Tables/Lounges: resource or capacity pool, occupancy limits, overlap prevention, pricing/terms, support and safety/privacy.
- VIP: capacity/slots, inclusions/exclusions, eligibility, Ticketing admission separation, pricing/terms, support and safety/privacy.
- Other: documented scarce resource, booking constraint/capacity, fulfilment proof, exception process, pricing/terms, support and category safety/compliance.

These are platform launch gates, not proof that every provider in the category is legally compliant. Any jurisdiction-specific restricted document requirement still needs its own reviewed matrix.

## 4. Inventory and reservation engines

### 4.1 Quantity-pool inventory

- One pool belongs to an offering.
- Provider allocations are tracked separately from committed quantity.
- Customer holds are user-scoped and idempotent.
- Holds snapshot the offering version and expire.
- Availability accounts for allocations, active holds and committed quantity.
- The booking converter supports `QUANTITY_POOL`.

**Limit:** a quantity-pool hold does not itself carry an immutable commercial quote. Do not use the browser's offering price as an order price. Commerce needs a server-issued quote bound to the offering version and exact quantity before this source can be sold through Commerce.

### 4.2 Physical stock by variant and location

- A provider has fulfilment locations.
- Offerings have sellable variants with SKU, unit label and units-per-sellable.
- Variant commercial versions are immutable and store NGN amount in BigInt minor units, currency and pricing unit.
- Stock balances track on-hand, quarantined, held and committed quantities.
- Stock movements are idempotent and append-only.
- Quotes snapshot offering/version, variant/version, location, quantity, amount, currency, pricing unit and expiry.
- Quote TTL is five minutes; stock reservation uses a quote and has its own hold expiry.
- The stock variant creation path currently allows only `DINING` and `DRINKS`.
- Drinks stock quote/reservation explicitly rejects age-restricted offerings.

**Assessment:** this is the most complete quote-backed physical-stock path. It is not a generic replacement for quantity pools or time-slot capacity. Its commercial contract is specific to a variant at a location.

### 4.3 Time-slot capacity

- An occurrence binds a published offering version, timezone, service start/end, pre/post buffer and blocked interval.
- Capacity mode has an explicit capacity record and committed quantity.
- Customer holds are idempotent, user-scoped and expire.
- Capacity changes cannot reduce below committed quantity.
- Confirmed bookings and committed occupancies prevent unsafe schedule changes.
- The booking converter supports `CAPACITY_SESSION`.

**Limit:** the hold is a time/capacity commitment, not a price quote. The trusted booking confirmation verifier supplies the quote when the hold is converted. A Commerce adapter must obtain and bind a server-issued immutable quote to the selected occurrence and quantity.

### 4.4 Exclusive-resource time slots

- Providers define physical resources and resource groups.
- Occurrences bind an active resource group over the full blocked interval.
- Holds reserve a specific resource and account for pre/post buffers.
- Occupancy records move from HELD to COMMITTED/RELEASED/EXPIRED.
- Overlapping blocked intervals are prevented.
- The booking converter supports `EXCLUSIVE_RESOURCE`.

**Limit:** like capacity sessions, the hold does not provide a complete commercial quote. A trusted quote must be produced and bound to the exact resource/occurrence before Commerce can safely confirm it.

### 4.5 Accommodation room-night engine

- Property and room category are provider-owned operational records.
- Room categories carry max occupancy, physical unit count and specifications.
- Physical capacity requires active verified capacity evidence.
- Provider allocations are date-ranged and materialized into per-night quantities.
- Per-night locks and allocation adjustments protect concurrency and capacity.
- Customer holds span check-in to check-out and allocate each night, potentially across multiple provider allocation lots.
- Holds snapshot property, room category, offering version, dates, room quantity and release-cutoff terms.
- Hold expiry/release and allocation release cutoffs are separate constraints.

**Critical gap:** accommodation holds are not a supported source type in `VybeBookingSourceType` or `confirmVybeBookingFromHold`. The Commerce design explicitly excludes accommodation until a dedicated conversion contract handles multi-night allocation, cutoff and cancellation semantics. Do not route room-night holds through the quantity-pool or time-slot converter.

## 5. Booking confirmation and Commerce boundary

The current trusted booking converter accepts only:

- `QUANTITY_POOL`
- `CAPACITY_SESSION`
- `EXCLUSIVE_RESOURCE`

It checks the source hold owner, active/unexpired state, source type, exact hold identity, and trusted confirmation evidence. It snapshots the offering, quote and accepted terms and creates the booking atomically with source inventory commitment/occupancy updates. `externalOrderItemReference` is unique and supports a durable Commerce item link.

The verifier interface currently returns `amountMinor: number`, and validation requires a JavaScript safe integer. The approved Commerce contract uses decimal integer strings across service/JSON boundaries and BigInt/integer arithmetic internally. **This mismatch must be resolved before the Commerce/Vybe adapter is implemented.**

The booking model also requires `providerOrganizationId` and stores it alongside `providerProfileId`. This field cannot be dropped or casually renamed during Provider Entity work. Audit whether it is:

- a legacy owner reference,
- an event/service relationship context,
- or a transaction-time provider organization snapshot.

The approved architecture says Provider Entity owns fulfilment, while an Organization/event/engagement context may remain attached to a booking. The schema should represent those concepts separately.

## 6. Provider Showcase and media compatibility

Current media is not independently Provider-owned:

- `MediaAsset.organizationId` is required.
- Upload routes/service require an Organization ID and Organization authority.
- Cloudinary IDs are created under organization-oriented paths.
- `MediaAttachment` can attach media to event, offering version or Organization, but the asset itself remains Organization-scoped.
- Existing media purposes include event cover/gallery, organization branding and Vybe offering.
- Offering content currently sets `mediaRefs.max(0)`; attachments are the existing media association mechanism.

Therefore, a Provider Showcase implementation cannot be completed by adding a gallery field to the frontend or reusing organization media uploads. It requires Provider Entity-owned asset authorization, explicit publication state, consent history and a separate optional platform-promotion permission. Public Showcase media must remain distinct from restricted category compliance records.

## 7. What the current code does not yet support

1. Independent Provider Entity ownership. Provider profiles, applications, approvals, offerings, inventory, time slots, accommodation and bookings remain Organization-rooted.
2. Controlled subcategory IDs and taxonomy versioning.
3. Structured application proposals that capture service, fulfilment, capacity, availability and pricing before approval.
4. Provider Showcase galleries/cover selection with Provider Entity ownership and publish/unpublish controls.
5. Separate optional platform-promotional consent and consent withdrawal history.
6. Generic server-issued quotes for quantity-pool and time-slot capacity/exclusive-resource bookings.
7. A Commerce-compatible accommodation booking conversion and cancellation saga.
8. A safe age-restricted drinks service workflow.
9. A dedicated VIP entitlement/access model that is cleanly separated from Ticketing admission.
10. A defined, bounded OTHER_SERVICES taxonomy and per-service fulfilment contract.
11. Integer-string money contract between Vybe booking verifier and Commerce; current verifier uses JavaScript number.
12. A clear booking model distinction between Provider Entity owner and Organization/event/engagement context.

## 8. Recommended category/subcategory decisions

These are design recommendations based on current code, not new implementation authorization.

### ACCOMMODATION

Keep one category with controlled property and room-type subcategories. The existing property/room-category and room-night engine is the canonical source. Do not create accommodation as generic time slots. Commerce remains excluded until its dedicated conversion contract exists.

### DINING

Split the service taxonomy at least conceptually into:

- Table/restaurant reservations (time-slot capacity, party size and turnaround).
- Prepared meals / food packages (quantity-pool or stock variants).
- Catering / off-site food service (needs explicit fulfilment location, event context, preparation capacity and fulfilment evidence; current model needs further audit before activation).

Do not use one generic `DINING` inventory model for all three.

### DRINKS

Keep beverage package/service as the category family, but separate non-age-restricted stock from age-restricted/alcohol service. Only the non-age-restricted stock workflow is currently supported by the stock quote/reservation path. Alcohol must remain disabled until its responsible-service, legal eligibility, quote, inventory and age-control requirements have a separately approved design.

### TABLES_LOUNGES

Use time-slot capacity for shared seating capacity and exclusive-resource reservations for individually reservable tables, booths or lounge resources. Define whether table bookings are per table, per seat, minimum spend or package; the current generic time-slot source does not decide the commercial pricing semantics.

### VIP_EXPERIENCES

Use only for a defined experience package with capacity or resource constraints. Ticketing admission remains owned by Ticketing. If an offering includes an event ticket, model the ticket as a separate Ticketing line and the VIP benefit as a separate Vybe service item; do not let a VIP offering mint admission rights.

### OTHER_SERVICES

Do not expose as an unrestricted applicant-selected category. Keep a controlled exception/review path. A proposed service must be mapped to an existing category or receive an approved subcategory, supply model, quote, booking, fulfilment and safety contract before publication.

## 9. Required gates before provider application API/schema design

1. Complete the independent Provider Entity ownership and authorization contract. This is a prerequisite, not a later cleanup.
2. Decide the controlled subcategories and map each one to exactly one supported initial fulfilment pattern or explicitly mark it unavailable.
3. For each subcategory, define customer unit of sale, price basis, capacity/stock model, fulfilment location, availability, cancellation and customer terms.
4. Define quote ownership and immutable quote snapshots for quantity-pool and time-slot sources.
5. Define a separate accommodation conversion/cancellation contract before including stays in Commerce.
6. Resolve the booking verifier's money type to decimal integer strings at boundaries.
7. Resolve `providerOrganizationId` semantics and preserve Organization/event/engagement context without using it as Provider ownership.
8. Define Provider Showcase media ownership and permissions separately from restricted verification.
9. Only then design the typed application proposal and category review API.

## 10. Audit acceptance

This audit is complete as a read-only compatibility assessment. It does not declare every category production-ready. No Prisma migration, API change, category activation, payment enablement or customer checkout behavior is approved by this document.
