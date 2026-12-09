# Event Platform — Product Blueprint

> **Engineering handoff:** Read [Project Handoff, Session Log and Integration Register](docs/PROJECT_HANDOFF.md) before starting work. Append a session closeout before stopping.

> **Local integration testing:** PostgreSQL test-database setup and safe commands are documented in [docs/LOCAL_POSTGRES_TESTING.md](docs/LOCAL_POSTGRES_TESTING.md). Integration tests require an explicitly configured local `TEST_DATABASE_URL`; they must not use the development or production Neon database.
>
> **Email operations:** SMTP/Resend provider setup, invitation token encryption and outbox delivery are documented in [docs/EMAIL_DELIVERY.md](docs/EMAIL_DELIVERY.md).
>
> **Implementation queue:** Dependency-ordered engineering work is tracked in [docs/WORK_TO_DO.md](docs/WORK_TO_DO.md).
>
> **Ticketing organizer contract:** Backend management APIs are implemented in [PR #72](https://github.com/Olexxee/Events/pull/72), governed by [docs/TICKETING_ORGANIZER_MANAGEMENT_DESIGN.md](docs/TICKETING_ORGANIZER_MANAGEMENT_DESIGN.md); audit and remediation history is tracked in [docs/TICKETING_CATALOGUE_AUDIT.md](docs/TICKETING_CATALOGUE_AUDIT.md).
>
> **Commerce boundary:** The current cross-domain order/reservation design gate is [docs/COMMERCE_ORCHESTRATION_DESIGN.md](docs/COMMERCE_ORCHESTRATION_DESIGN.md). It preserves Ticketing and Vybe inventory ownership and keeps Payments separate. The parallel Vybe booking/provider readiness audit is [docs/VYBE_COMMERCE_INTEGRATION_AUDIT.md](docs/VYBE_COMMERCE_INTEGRATION_AUDIT.md).
>
> **Vybe marketplace scope:** Category scope and activation gates are documented in [docs/VYBE_MARKETPLACE_SCOPE_AUDIT.md](docs/VYBE_MARKETPLACE_SCOPE_AUDIT.md); the proposed food and beverage stock contract is in [docs/VYBE_FOOD_BEVERAGE_INVENTORY_DESIGN.md](docs/VYBE_FOOD_BEVERAGE_INVENTORY_DESIGN.md). The variant/location/stock-ledger foundation has landed. Sellable variants have immutable commercial price versions and five-minute server-issued quote snapshots. Customers can create quote-backed, expiring stock holds and release them; provider location, variant, balance and movement-history reads are organization-scoped and cursor-paginated. Providers can pause/resume locations and variants through audited, version-checked lifecycle controls in [PR #83](https://github.com/Olexxee/Events/pull/83). The provider workspace UI remains pending. The private evidence architecture and backend implementation are merged in [PR #85](https://github.com/Olexxee/Events/pull/85) and documented in [docs/VYBE_PRIVATE_EVIDENCE_DESIGN.md](docs/VYBE_PRIVATE_EVIDENCE_DESIGN.md). Production uploads remain disabled until ClamAV is provisioned on the private service network and `CLAMAV_HOST` / `CLAMAV_PORT` are configured. Upload/download rate limits and an evidence retention policy are still required before production rollout. Commerce order commitment, provider fulfilment and customer checkout remain unavailable.

> **Status:** Shared foundation, Identity & Access, organizer applications, Event marketplace core, Ticketing catalogue/holds, organizer management APIs/UI, guest-readable public catalogue and public selection preview, and Vybe provider, catalogue, quantity-pool inventory, and time-slot provider setup implemented; public time-slot occurrence discovery merged; public time-slot and accommodation room-category discovery merged; customer availability is read-only; capacity-session and exclusive-resource time-slot holds implemented; booking lifecycle design approved in [docs/VYBE_BOOKING_DESIGN.md](docs/VYBE_BOOKING_DESIGN.md); staged category activation remains gated by operational readiness  
> **Market:** Nigeria  
> **Repository purpose:** Product requirements, business rules, architecture decisions, and implementation tracking.  
> **Implementation status:** Shared foundation and Identity & Access are merged (PRs #1 and #2). The lightweight organizer application workflow is merged in [PR #5](https://github.com/Olexxee/Events/pull/5), and the Event marketplace design gate is merged in [PR #6](https://github.com/Olexxee/Events/pull/6). The Event core is implemented in [PR #7](https://github.com/Olexxee/Events/pull/7), and PostgreSQL migration/integration verification is merged in [PR #8](https://github.com/Olexxee/Events/pull/8). The Event Access design gate and implementation are merged in [PR #10](https://github.com/Olexxee/Events/pull/10). Ticketing & Admission design defaults are approved and the first catalog/inventory-holds implementation slice is merged in [PR #12](https://github.com/Olexxee/Events/pull/12). Vybe provider governance is implemented in [PR #16](https://github.com/Olexxee/Events/pull/16); catalogue drafts, immutable versions, and staged category activation are implemented separately. Time-slot schema and integrity hardening are merged in [PR #22](https://github.com/Olexxee/Events/pull/22) and [PR #23](https://github.com/Olexxee/Events/pull/23); provider occurrence/resource setup is merged in [PR #24](https://github.com/Olexxee/Events/pull/24); capacity-session holds are implemented in [PR #26](https://github.com/Olexxee/Events/pull/26), and exclusive-resource holds are implemented in [PR #27](https://github.com/Olexxee/Events/pull/27). Public time-slot discovery is implemented in [PR #54](https://github.com/Olexxee/Events/pull/54) and specified in [docs/VYBE_PUBLIC_TIME_SLOT_DISCOVERY.md](docs/VYBE_PUBLIC_TIME_SLOT_DISCOVERY.md); public accommodation room-category discovery is implemented in [PR #55](https://github.com/Olexxee/Events/pull/55) and specified in [docs/VYBE_PUBLIC_ACCOMMODATION_DISCOVERY.md](docs/VYBE_PUBLIC_ACCOMMODATION_DISCOVERY.md). Customer booking readiness and integration gaps are recorded in [docs/VYBE_CUSTOMER_BOOKING_READINESS_AUDIT.md](docs/VYBE_CUSTOMER_BOOKING_READINESS_AUDIT.md). The booking lifecycle design gate is approved in [docs/VYBE_BOOKING_DESIGN.md](docs/VYBE_BOOKING_DESIGN.md); customer booking reads, structured cancellation-policy snapshots, atomic customer cancellation, and regression hardening are implemented in PRs #39–#42; provider/platform cancellation is proposed in [docs/VYBE_PROVIDER_PLATFORM_CANCELLATION_DESIGN.md](docs/VYBE_PROVIDER_PLATFORM_CANCELLATION_DESIGN.md); the proposed physical schema and migration review is documented in [docs/VYBE_BOOKING_SCHEMA_REVIEW.md](docs/VYBE_BOOKING_SCHEMA_REVIEW.md), with the physical schema review approved and Slice A merged in [PR #36](https://github.com/Olexxee/Events/pull/36); transactional hold conversion is implemented in [PR #37](https://github.com/Olexxee/Events/pull/37).

The initial backend stack is Node.js 22, TypeScript (strict mode, ESM), Express 5, PostgreSQL, Prisma 6, Zod, and Vitest. The API namespace is /api/v1. The separate [customer-facing frontend](https://github.com/Olexxee/event-frontend) now integrates public event discovery/details, browser identity, organizer onboarding, organization context selection, managed event listing, draft creation/editing and backend-gated publishing. The backend read APIs for the Vybe provider workspace are implemented in [Vybe Provider Workspace Read Contracts](docs/VYBE_PROVIDER_WORKSPACE_READ_CONTRACTS.md). Organization owners and admins can also read organization-scoped organizer application history through the authenticated organizer workspace contract; the applicant-only endpoint remains available for personal application history. the frontend provider workspace/editor remains outstanding. Customer attendee access/registration, ticketing checkout/admission and platform-admin experiences remain outstanding. The foundation is being implemented before Events, Vybe, Connect, and other domain modules. The shared Cloudinary media foundation is being implemented in [docs/SHARED_MEDIA_DESIGN.md](docs/SHARED_MEDIA_DESIGN.md); server-managed multipart image/video upload and metadata lifecycle APIs are documented in [docs/SHARED_MEDIA_DESIGN.md](docs/SHARED_MEDIA_DESIGN.md). Vybe is the customer-facing experiences marketplace brand; its marketplace design is maintained in [docs/VYBE_DESIGN.md](docs/VYBE_DESIGN.md), and the proposed booking lifecycle is documented in [docs/VYBE_BOOKING_DESIGN.md](docs/VYBE_BOOKING_DESIGN.md).

This document records decisions made during product discovery. It distinguishes confirmed decisions from recommendations and unresolved questions so implementation does not accidentally turn assumptions into business rules.

## 1. Product identity and vision

**Product identity:** Events is an integrated event ecosystem connecting organizers, attendees, experience providers, and communities through one coordinated platform. **Vybe** is the customer-facing brand for the platform's experiences and booking marketplace.

**Product purpose:** Build infrastructure that connects the event industry by coordinating the relationships, services, and transactions involved in discovering, organizing, attending, and participating in events.

The ecosystem has three interconnected pillars:

- **Events:** Event creation, publishing, discovery, ticketing, admission, attendee management, and organizer operations.
- **Vybe:** Accommodation, dining, drinks, VIP experiences, tables, lounges, and other bookable experiences and services.
- **Connect:** Event-scoped, opt-in participant discovery, mutual connections, and communication around shared event participation.

These are connected product capabilities, not three unrelated applications. They should share appropriate identity, organization relationships, commerce infrastructure, and platform governance while retaining clear domain ownership.

The product is intended to support the event lifecycle:

- **Before:** discovery, registration, ticketing, hospitality reservations, and participant connections.
- **During:** admission, check-in, hospitality fulfilment, attendee services, and event coordination.
- **After:** settlement, reviews, continued connections within the applicable policy, community engagement, and future event discovery.

The long-term ambition is industry-wide event infrastructure. This is a strategic direction, not a commitment to launch every capability simultaneously. Initial market focus, release boundaries, and MVP scope remain to be defined.

The platform's initial market remains Nigeria. Product scope must be validated against the needs of organizers, attendees, and providers rather than assuming every event category or stakeholder can be served equally well at launch.

## 2. Confirmed business decisions

| Area                                    | Confirmed decision                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial launch market                   | Osun State, Nigeria                                                                                                                                                                                                                                                                                                                                                                          |
| Initial geographic coverage             | Statewide product coverage across Osun State; initial organizer/provider recruitment concentration remains to be selected                                                                                                                                                                                                                                                                    |
| Expansion direction                     | Broader Nigerian market after validating the Osun State launch                                                                                                                                                                                                                                                                                                                               |
| Platform direction                      | Both a general event marketplace and an exclusive private-experiences offering                                                                                                                                                                                                                                                                                                               |
| Event categories at launch              | Both public and private events                                                                                                                                                                                                                                                                                                                                                               |
| Primary organizer customers             | Independent organizers and professional event organizers                                                                                                                                                                                                                                                                                                                                     |
| Additional supported organizer segments | Corporate and institutional organizers; curated-experience operators                                                                                                                                                                                                                                                                                                                         |
| Organizer access                        | Any registered user may apply for organizer access; approval is lightweight and does not require business/CAC registration for ordinary event organizing                                                                                                                                                                                                                                     |
| Organizer publishing                    | Approved organizers can publish without manual approval of every event; platform moderation, risk-based event review, limits, suspension, and takedown powers remain                                                                                                                                                                                                                         |
| Payment handling                        | Platform collects customer payments centrally and reconciles organizer/partner obligations                                                                                                                                                                                                                                                                                                   |
| Monetization architecture               | Deferred until the billing phase; do not encode a final charging model in the shared foundation                                                                                                                                                                                                                                                                                              |
| Module charging                         | Each module may carry its own commercial rules; the eventual model may use module-level charges, organizer subscriptions/entitlements, or a combination                                                                                                                                                                                                                                      |
| Provider charging                       | Commercial charging rules and commission treatment remain open pending the billing phase                                                                                                                                                                                                                                                                                                     |
| Paid event promotion                    | Deferred; no paid placement or sponsored ranking at initial launch                                                                                                                                                                                                                                                                                                                           |
| Refund governance                       | Events retains final authority over refunds governed by platform policy; organizers and providers may supply evidence but cannot independently override platform decisions                                                                                                                                                                                                                   |
| Service delivery responsibility         | Organizers and hospitality providers are responsible for delivering the events and services they offer; Events owns marketplace governance and dispute coordination                                                                                                                                                                                                                          |
| Customer support                        | One centralized support system with domain-specific routing and escalation                                                                                                                                                                                                                                                                                                                   |
| Financial source of truth               | Events maintains the authoritative ledger, financial records, and settlement records                                                                                                                                                                                                                                                                                                         |
| Accommodation supply                    | Organizers and approved accommodation partners may supply rooms; every supplier must pass hospitality-specific approval before listing, separate from organizer/event-publishing verification. Existing organizer accounts can be reused without creating duplicate organizations.                                                                                                           |
| Connect scope                           | Connect is limited to attendees of the same event                                                                                                                                                                                                                                                                                                                                            |
| Connect model                           | Optional, consent-based social discovery and mutual introductions; it does not sell or guarantee access to another person                                                                                                                                                                                                                                                                    |
| Hospitality providers                   | Organizers and platform-approved hospitality partners; organizer verification does not grant hospitality approval. Organizers must pass the separate hospitality-provider approval before listing hospitality inventory, using their existing organization account.                                                                                                                          |
| Hospitality checkout                    | Standalone hospitality bookings and combined ticket + hospitality checkout                                                                                                                                                                                                                                                                                                                   |
| Connect eligibility                     | Verified ticket holders and organizer-approved guests, with explicit event-scoped opt-in                                                                                                                                                                                                                                                                                                     |
| Post-event Connect                      | Existing connections may continue for a defined period; exact duration remains open                                                                                                                                                                                                                                                                                                          |
| Private-event access                    | Organizer approval with platform admin oversight                                                                                                                                                                                                                                                                                                                                             |
| Hospitality reservation model           | Every hospitality provider publishes reservable inventory; controlled/synchronized inventory is held during checkout and confirmed after verified payment, without per-booking provider approval. Provider confirmation is an explicitly disclosed exception when inventory cannot be guaranteed.                                                                                            |
| Accommodation inventory                 | Customers reserve a defined room category/quantity pool; the provider may assign the physical room later. Price is attached to category specifications, not used as the sole category definition. Hotels may allocate selected room categories/quantities to the platform while continuing to sell unallocated inventory independently.                                                      |
| Connect after cancellation              | Ticket cancellation/refund immediately revokes event Connect eligibility                                                                                                                                                                                                                                                                                                                     |
| Organizer settlements                   | Milestone releases with a final post-event balance; exact milestone configuration remains open                                                                                                                                                                                                                                                                                               |
| Event cancellation and hospitality      | Event cancellation triggers an item-by-item assessment of linked hospitality reservations, not automatic blanket cancellation. Event-dependent bookings normally follow the applicable event cancellation policy; independently valid bookings may remain active if the customer chooses and supplier terms allow. Partner-supplied bookings are coordinated under disclosed supplier terms. |

### 2.1 Monetization — deferred

The commercial model is intentionally deferred. The product may charge independently for the modules an organizer chooses to use, use subscriptions that grant access to selected modules, or combine these approaches. No option has been selected.

Keep these concerns separate:

- **Module capability/access:** whether an organizer or account is entitled to use a module.
- **Commercial agreement:** what is charged, to whom, and under which pricing terms.
- **Transaction accounting:** what was collected, earned, owed, refunded, or settled.

The shared foundation must not hardcode subscription plans, module prices, commission rates, customer fees, or billing eligibility. When billing is designed, pricing rules must be configurable and versioned, and each transaction must retain the applicable pricing snapshot. Existing product policies about refunds, centralized financial records, and settlement governance remain product requirements; they do not authorize choosing fee rates or a charging model now.

## 3. Product principles

1. **One platform, shared engines:** public events, private parties, and premium experiences use the same core event, ticketing, commerce, and financial infrastructure.
2. **Configuration over hardcoding:** event access, ticket benefits, fees, venue disclosure, and refund terms should be configurable within platform policy.
3. **Inventory-backed promises:** a ticket description is not proof that a room, seat, drink, or other scarce benefit has been reserved. Hospitality providers publish defined reservable inventory; controlled inventory is held during checkout and confirmed only after verified payment.
4. **Central financial truth:** all collections, allocations, refunds, reversals, fees, liabilities, and payouts must be represented in an auditable ledger.
5. **Least-privilege access:** organizers, staff, and partners only see the data required for their responsibilities.
6. **Consent and personal autonomy:** Connect participation is voluntary. A ticket never entitles its holder to another attendee, a date, intimacy, sexual activity, or private contact details.
7. **Safety by design:** identity verification, incident reporting, moderation, privacy, and venue safety are product requirements, not optional later additions.
8. **Nigeria-first operations:** currency, cities, payment rails, customer communications, applicable law, and operational policies must be designed for the Nigerian market.

## 4. Event categories and access

### 4.1 Event categories

The platform supports at least:

- Public events: concerts, festivals, parties, networking, and other public gatherings.
- Private events: restricted guest lists, private venues, limited capacity, and controlled admission.
- Premium experiences: curated experiences that may bundle hospitality, accommodation, premium access, or other defined benefits.

These are product categories/configurations, not separate applications or backends.

### 4.2 Visibility

Each event should support:

- **Public:** discoverable through platform browsing and search.
- **Unlisted:** not generally discoverable; accessible through a private link.
- **Invitation-only:** visible or purchasable only by invited/approved accounts, according to event rules.

Visibility is separate from purchase eligibility.

### 4.3 Purchase/access policy

Each event should be able to select:

- **Open:** eligible customers can purchase while inventory is available.
- **Approval required:** customer requests access and must be approved before purchase is finalized.
- **Invitation-only:** only invited/approved accounts can purchase.

Open organizer publishing does not mean every event is automatically unrestricted. Users must first apply for and receive organizer access. The application is a short role request; ordinary organizers are not required to provide CAC, business-registration, or identity documents. The platform retains moderation, risk-based event review, suspension, and emergency takedown powers.

### 4.4 Event lifecycle

Proposed lifecycle:

- Draft
- Published
- Sales paused
- Ongoing
- Completed
- Cancelled

Sold-out status is derived from ticket inventory rather than stored as the event lifecycle. An event may also have a separate review/moderation state. Organizers must not silently change material details such as date, venue, price, or included benefits after sales begin. Material changes require customer notification and the applicable refund/transfer options.

## 5. User roles and workspaces

An account may hold more than one role, subject to verification and authorization.

| Role                   | Main responsibilities                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| Attendee               | Discover events, buy tickets, manage bookings, attend events, optionally use Connect       |
| Organizer              | Create and manage events, tickets, guests, event operations, and view financial statements |
| Organizer staff        | Perform explicitly assigned event operations such as check-in                              |
| Hospitality partner    | Fulfil assigned hospitality orders or reservations                                         |
| Platform admin         | Organizer/event verification, moderation, support, operational oversight                   |
| Platform finance/admin | Reconciliation, refunds, payout review, financial reporting                                |
| Super admin            | Platform-wide configuration and privileged administration                                  |

### 5.1 Organizer onboarding

Any registered user can create an organization and apply for organizer access. Ordinary organizers are not required to submit CAC documents, business-registration records, identity documents, or routine KYC evidence. The application asks the organization owner to explain the intended organizing activity; a website is optional. A platform administrator approves or rejects the application with a recorded reason.

Approved organizations may publish eligible events without manual approval of every event. Approval does not authorize hospitality listings or bypass event moderation. Payout-beneficiary verification is a separate Finance-owned control required before the first settlement, not before applying or publishing. Additional evidence may be requested only for a documented legal requirement or specific risk trigger. The platform retains moderation, event-level review, suspension, and takedown powers.

The application endpoints and status rules are documented in [Organizer Role Applications](docs/ORGANIZER_VERIFICATION_DESIGN.md).

### 5.2 Trust levels

Potential organizer states:

- Pending
- Verified
- Established
- Restricted
- Suspended

Trust levels may influence transaction limits, payout schedules, or additional checks. They must not exempt organizers from platform rules.

## 6. Ticketing and entitlements

Keep these concepts separate:

### 6.1 Ticket

The ticket represents the admission right for a specific attendee to a specific event, subject to the event's terms and validation rules.

### 6.2 Entitlements

Entitlements are benefits included with a ticket, for example:

- General or VIP admission
- Drink tokens or defined beverage allocations
- Lounge or seating access
- Hospitality access
- Other organizer-defined, operationally fulfilable benefits

An entitlement must have clear quantity, eligibility, validity, and redemption rules where applicable.

### 6.3 Add-ons

Add-ons are optional purchases made alongside or after ticket purchase, such as extra hospitality packages or accommodation. Add-on fee treatment is still undecided.

### 6.4 Reservations

Reservations allocate scarce inventory, such as a specific room or room category. A reservation is not merely descriptive ticket text.

### 6.5 Inventory and checkout requirements

- Inventory holds must expire after a defined checkout period.
- Inventory reservation and order creation must be concurrency-safe and transactional.
- Payment confirmation must be verified server-side with the payment provider.
- A ticket or reservation must not be confirmed solely because the frontend reports payment success.
- Failed, abandoned, or expired checkouts must release held inventory safely.
- Duplicate payment notifications must not create duplicate tickets, reservations, or ledger entries.
- Idempotency must protect payment, ticket issuance, refunds, and other financial operations.

## 7. Payments, fees, ledger, and settlements

### 7.1 Centralized collection

The platform is the central payment collection and reconciliation point. The customer pays through the platform's supported payment provider. The backend verifies the transaction and allocates the resulting obligations.

The exact legal, payment-provider, tax, and settlement structure must be validated before production launch. Central collection must not be treated as permission to commingle funds or disregard applicable payment-provider rules.

### 7.2 Financial records

The platform should maintain an auditable double-entry ledger. Do not use a mutable organizer balance as the sole source of financial truth.

Track at least:

- Customer gross payment
- Ticket face value
- Any customer-facing charge, where the selected commercial model applies one
- Any organizer/provider charge or commission, where the selected commercial model applies
- Processor charges
- Taxes and statutory deductions where applicable
- Organizer payable
- Hospitality/accommodation partner payable where applicable
- Refund liabilities
- Refunds and reversals
- Chargebacks and disputes
- Payouts and settlement references
- Platform revenue

Customer payment, organizer proceeds, and platform revenue are different amounts and must be reported separately.

### 7.3 Commercial configuration

The charging model is deferred to the billing phase. The eventual design may charge per module, grant module access through organizer subscriptions/entitlements, or combine these approaches. No model or rates are approved.

The architecture must keep module access/entitlement separate from commercial pricing and transaction accounting. When billing is designed, pricing rules must be configurable and versioned, and each charge must retain an immutable snapshot of the applicable rule. Do not implement fee rules, subscription plans, module prices, or commission calculations in the shared foundation.

### 7.4 Organizer payouts

**Confirmed model:** organizer earnings are released through milestones, followed by a final post-event balance. The exact milestone percentages, dates, reserve amounts, eligibility conditions, and release approvals remain open and must be configurable/versioned rather than hardcoded.

The settlement engine must support eligibility checks, reconciliation, holds for documented disputes/refunds/risk controls, payout execution, failed-payout recovery, and a final post-event reconciliation. A payout must never exceed the organizer's reconciled, eligible payable balance. Any risk-based variation by organizer trust level requires an approved policy and must be disclosed contractually.

**Hospitality purchasing and organizer control are separate from organizer settlement.** Hospitality may be purchased through attendee-led checkout (including as a ticket add-on) or arranged/booked by the organizer for the event. The purchaser is responsible for the applicable payment: attendees pay for their selected items; organizers pay for hospitality they arrange for the event. Full payment before provider commitment is the default. Deposits or staged payments are permitted only where the provider explicitly agrees to those commercial terms; instalments are not a default platform entitlement.

Organizers may configure and offer approved hospitality features they own, control, or are contractually authorized to sell. An organizer must not advertise or sell inventory that has not been secured or contractually allocated. Partial or delayed organizer earnings settlements must not, by themselves, prevent the organizer from managing otherwise-authorized event features. Purchasing/booking, offering/configuration, fulfilment, and organizer/provider settlement are separate workflows. Settlement milestones do not delay a customer's paid reservation or a provider's commitment once the applicable purchase conditions have been satisfied.

### 7.5 Financial invariants

- Every verified collection must be recorded once.
- Every allocation must balance.
- Refunds must reverse or offset the original financial allocations accurately.
- Any applied price/charge snapshots must remain immutable; do not create snapshots for hypothetical or unapplied fees.
- Payouts must not exceed eligible payable balances.
- Manual adjustments require a reason, actor, timestamp, and audit trail.
- Payment-provider webhooks must be authenticated and processed idempotently.

## 8. Refunds, cancellations, and disputes

The platform owns the refund framework and administers refund decisions. Organizers may offer terms more generous than the platform minimum, but cannot override mandatory platform protections or applicable law.

Proposed scenarios to define in the detailed policy:

| Scenario                        | Product requirement                                         |
| ------------------------------- | ----------------------------------------------------------- |
| Organizer cancels event         | Provide the applicable full-refund path                     |
| Platform cancels event          | Provide the applicable full-refund path                     |
| Material date or venue change   | Notify affected buyers and provide defined options          |
| Event postponed                 | Define transfer, acceptance, and refund options             |
| Duplicate payment               | Reverse the duplicate collection                            |
| Payment fails                   | Do not issue ticket or confirm reservation                  |
| Customer cancellation           | Apply the disclosed ticket/add-on policy and applicable law |
| Hospitality benefit unavailable | Define replacement or affected-benefit refund               |
| Chargeback/dispute              | Record evidence, status, deadlines, and financial impact    |

The checkout must display the applicable terms before payment and retain the exact policy version accepted by the customer.

Ticket, add-on, accommodation, partial, and chargeback cases must be represented separately. The platform must not assume they share identical refund rules.

### Event cancellation and linked hospitality

Cancelling an event must trigger an assessment of each linked hospitality order item or reservation; it must not blindly cancel every booking. Determine whether the booking was event-dependent or independently valid, then apply the disclosed customer terms and supplier agreement:

- Hospitality booked specifically to attend the cancelled event will normally follow the applicable event-cancellation policy.
- An independently useful accommodation or hospitality reservation may remain valid when the customer chooses to keep it and the supplier terms permit continuation.
- For partner-supplied inventory, the platform coordinates the outcome with the supplier under the terms disclosed before purchase; supplier involvement does not remove the platform's responsibility to administer the customer-facing process.
- Track cancellation, continuation, replacement, and refund outcomes per order item/reservation. Do not infer that cancelling one item cancels the entire order.
- Notify affected customers of the available outcomes and any action or deadline required from them.

The financial policy must also define who bears costs when a refund is required after an organizer or supplier has already been paid. This is still an open business decision.

## 9. Accommodation

Both supply models are supported.

### 9.1 Organizer-supplied

The organizer controls the room inventory they are authorized to offer and is responsible for accurate availability and fulfilment.

### 9.2 Partner-supplied

An approved accommodation partner supplies inventory and fulfils reservations through a restricted partner workspace.

### 9.3 Shared reservation engine

Every room or room category should have:

- Supplier/owner
- City and location
- Inventory identifier
- Room category
- Available quantity or synchronized availability
- Occupancy limit
- Price and pricing rules
- Check-in/check-out rules
- Cancellation terms
- Reservation status

The accommodation confirmation flow depends on inventory reliability. Where inventory is controlled by the platform or synchronized with sufficiently reliable availability, reserve inventory atomically, verify payment, and confirm instantly. Where availability cannot be guaranteed, create a provider-confirmation request and do not represent the booking as confirmed until the provider accepts. The payment authorization/capture policy while awaiting provider confirmation remains open. Failed, rejected, or expired requests must release inventory and follow the applicable refund policy.

**Confirmed external-inventory policy:** use a phased hybrid model. At launch, allocated inventory is the default: a hotel allocates selected room categories and quantities to the platform, retains control of unallocated categories/rooms, and must honour the platform's confirmed allocation. The platform controls holds and consumption inside its allocated pool. Allocation size, effective dates, release/cut-off rules, and reconciliation responsibilities must be agreed and recorded; unused-inventory release terms are not yet standardized.\n\nExternal inventory integrations may be enabled after technical and operational certification. An integration qualifies for instant confirmation only if it supports sufficiently fresh availability plus an actual atomic reservation/hold operation, idempotent requests, confirmation and cancellation outcomes, and reconciliation for missed or delayed callbacks. A read-only or stale availability response is not proof that inventory can be reserved. If the external system cannot guarantee a reservation, use the explicitly disclosed provider-confirmation path instead.\n\nProviders without reliable integrations may use provider-confirmed requests; customers must see pending status and the payment authorization/capture policy for this path remains open. The platform must never show a reservation as confirmed merely because an external availability lookup returned a positive result. Unsynchronized duplicate inventory is not acceptable.

Accommodation commission/fee treatment, supplier settlement terms, and the exact division of refund liability remain open.

## 10. Vybe catalogue: hospitality, dining and drinks

Organizers may provide hospitality themselves or use approved partners.

The catalogue may support alcoholic and non-alcoholic beverages, subject to applicable licensing, age restrictions, and responsible-service requirements.

Ticket entitlements and add-on purchases should generate auditable redemption records. A token or benefit must not be redeemed more than once.

Operational requirements:

- Staff see only the fulfilment information they need.
- Redemption is linked to the ticket/order and recorded with timestamp and staff identity.
- Corrections and reversals are audited.
- Age checks and refusal-of-service procedures apply where legally required.
- The platform must not imply that a beverage entitlement overrides venue licensing or responsible-service rules.

## 11. Private events and venue disclosure

Private events may withhold the exact venue address until a defined post-purchase point.

Proposed disclosure levels:

| Information                  | Suggested disclosure                                  |
| ---------------------------- | ----------------------------------------------------- |
| City                         | Before purchase                                       |
| General area/neighbourhood   | Before purchase, where appropriate                    |
| Exact venue address          | After verified payment/eligibility                    |
| Detailed access instructions | After confirmation, potentially nearer event time     |
| Sensitive entry code         | Restricted to eligible attendees and only when needed |

This is a proposed policy, not a final legal or operational rule. Buyers must receive enough location information before purchase to make an informed decision.

Exact venue data must not leak through public event APIs, page metadata, search indexing, image metadata, or unauthenticated endpoints. If a ticket is refunded or revoked, access to restricted event details should be reviewed/revoked as appropriate.

Private events require suitable venue capacity controls, admission validation, safety procedures, and incident reporting.

## 12. Connect — event-specific social discovery

Connect is limited to attendees of the same event and is optional.

Initial product requirements:

- Connect eligibility is limited to verified ticket holders and organizer-approved guests.
- Eligibility and consent are separate: every eligible participant must explicitly opt in for that event.
- Ticket cancellation or refund immediately revokes event Connect eligibility; asynchronous cleanup cannot be the only authorization control.
- Existing connections may continue for a defined post-event period; the exact duration remains open and configurable.
- Only eligible, verified adults may participate.
- Each participant creates and controls their own profile.
- No administrator-created or uploaded profiles without the individual's direct application and consent.
- Participants explicitly opt in to each event.
- Participants control which profile details are visible.
- Interest is voluntary.
- An introduction requires mutual acceptance.
- Declining does not trigger a penalty or repeated unwanted requests.
- Blocking and reporting are available.
- Participants can withdraw at any time.
- Private contact details are not disclosed by default.
- Organizers cannot treat attendee profiles as inventory or assign people to ticket buyers.

Connect does not sell or guarantee access to another person, companionship, a date, intimacy, or sexual activity. Ticket purchase does not create any entitlement to another attendee. The platform should not facilitate paid sexual-service arrangements.

Messaging after mutual acceptance may be considered, subject to safety, moderation, privacy, and abuse-prevention requirements.

## 13. Safety, privacy, and compliance

This platform will process identity, payment, location, attendance, and potentially sensitive social-profile data. Privacy and safety must be designed into the system.

Requirements include:

- Adult eligibility and proportionate age/identity verification
- Data minimization and purpose limitation
- Explicit opt-in for Connect
- Strong access controls and audit logs
- Secure handling of identity documents and private venue data
- Retention and deletion policies
- User blocking and reporting
- Incident escalation and response workflows
- Organizer and partner terms
- Venue safety and emergency procedures
- Abuse, fraud, and suspicious-event monitoring
- Appropriate consent and privacy notices

Before launch, obtain Nigerian legal and compliance advice on the actual operating model, including applicable event/venue requirements, data protection, consumer protection, payment processing, tax, alcohol licensing, and any restrictions relevant to social-discovery features. Do not assume that describing an event as private removes regulatory obligations.

## 14. Workspaces

### Customer workspace

- Account and verification
- Event discovery and filters
- Event details and access requirements
- Ticket selection and checkout
- Tickets and QR codes
- Entitlements and redemption status
- Add-ons and accommodation reservations
- Event notifications
- Optional Connect
- Refund and support requests

### Organizer workspace

- Organizer profile and verification
- Event creation and management
- Ticket categories, prices, and capacity
- Entitlement and add-on configuration
- Guest list and admission operations
- Staff access and permissions
- Hospitality/accommodation coordination
- Sales and financial statements
- Refund requests and event-change workflows
- Payout/settlement visibility

### Vybe provider workspace

- Partner profile and approval
- Assigned inventory or fulfilment orders
- Room availability and reservations, where applicable
- Drink/order fulfilment, where applicable
- Limited guest information required for fulfilment
- Settlement statements
- Support and incident reporting

### Platform administration workspace

- Organizer verification and risk controls
- Event moderation and takedowns
- Customer support
- Refund administration
- Payment and ledger reconciliation
- Payout oversight
- Partner verification
- Safety reports and incident management
- Platform fee and policy configuration
- Audit logs and operational reporting

## 15. Geography and discovery

The platform launches in multiple Nigerian cities. The initial city list and launch sequence are not yet finalized.

The data model should support:

- Multiple cities
- State and city association
- Venue and neighbourhood/area
- Organizer operating across cities
- Event discovery by city, date, category, and access type
- Accommodation and hospitality suppliers by service area

Potential initial city candidates discussed include Lagos, Abuja, Port Harcourt, and Ibadan. This is a shortlist for evaluation, not a final launch commitment or market ranking.

## 16. Confirmed technical direction and implementation constraints

The backend foundation uses the following confirmed stack:

- Runtime: Node.js 22
- Backend: Express 5, TypeScript strict mode, ES modules
- Database: PostgreSQL
- ORM: Prisma 6
- Validation: Zod
- Logging: Pino
- Tests: Vitest and Supertest
- API namespace: `/api/v1`

Frontend technology and external providers for payments, email, and media are not part of the current backend foundation and remain subject to their respective implementation decisions. Do not introduce provider-specific integrations during foundation work without explicit authorization.

### Backend architecture

Prefer a modular monolith initially. Keep clear domain boundaries without introducing microservices prematurely.

Preferred request flow:

route → authentication/authorization → validator → controller → service → repository/database

- Controllers remain thin.
- Services own business rules.
- Database/repository layer owns persistence and transaction boundaries.
- Centralized error handling and consistent response envelopes.
- Payment, inventory, ticket issuance, refunds, and ledger posting require explicit idempotency and transaction design.
- Background jobs should be durable and observable; job ownership and hosting strategy are still open.

Potential domains:

- identity-and-access
- organizers
- events
- venues-and-geography
- ticketing
- inventory
- orders-and-checkout
- payments
- ledger-and-settlements
- refunds-and-disputes
- hospitality
- accommodation
- guest-operations
- connect
- notifications
- moderation-and-safety
- reporting-and-audit

## 17. Delivery phases and implementation tracking

1. **Product and policy foundation:** foundational product boundaries and key business rules have been recorded. Commercial pricing remains deferred to the billing phase.
2. **Platform foundation and Identity & Access:** the shared Node 22/strict TypeScript/Express 5 scaffold, centralized error/response handling, Prisma/PostgreSQL baseline, transactional outbox, request IDs, Zod validation, append-only audit persistence, and security foundation are merged. Identity & Access is merged in [PR #2](https://github.com/Olexxee/Events/pull/2): user accounts, scrypt password credentials, opaque revocable sessions, refresh-token rotation/reuse detection, organization memberships, and trusted platform/organization permission resolution. Its exact PR head passed Prisma validation, typecheck, lint, formatting, all 17 tests, and build before merge.
3. **Organizer access:** lightweight application schema, migration, submission/status endpoints, admin review, audit events, and permission boundaries implemented and merged in [PR #5](https://github.com/Olexxee/Events/pull/5). Publishing enforcement, applicant notifications, organizer terms, payout verification, and hospitality approval remain separate follow-up work.
4. **Event marketplace:** [design gate](docs/EVENT_MARKETPLACE_DESIGN.md) approved and Event core implemented in [PR #7](https://github.com/Olexxee/Events/pull/7). PostgreSQL migration execution and five database-backed Event integration tests are merged in [PR #8](https://github.com/Olexxee/Events/pull/8). Ticketing and downstream commerce remain excluded.
5. **Event Access:** [design gate](docs/EVENT_ACCESS_DESIGN.md) approved and implementation merged in [PR #10](https://github.com/Olexxee/Events/pull/10). Invitation, request, grant, revocation, platform holds, audit/outbox, and PostgreSQL integration coverage are implemented. Ticketing and Connect consumers remain follow-up integrations.
6. **Ticketing & Admission:** [design gate](docs/TICKETING_ADMISSION_DESIGN.md) approved. The first implementation slice (ticket types, immutable price/benefit versions, NGN catalogue, atomic multi-type inventory holds, and expiry) is merged in [PR #12](https://github.com/Olexxee/Events/pull/12). The catalogue audit is recorded in [PR #67](https://github.com/Olexxee/Events/pull/67); P1 validator/access corrections are merged in [PR #68](https://github.com/Olexxee/Events/pull/68); P2 idempotency, release-concurrency, schedule-eligibility, and organizer-read hardening are merged in [PR #70](https://github.com/Olexxee/Events/pull/70) after exact-head CI passed. The organizer management contract is merged in [PR #71](https://github.com/Olexxee/Events/pull/71), and the API implementation is merged in [PR #72](https://github.com/Olexxee/Events/pull/72) after exact-head CI run #634 passed. The API covers immutable version updates, sales rules, lifecycle transitions, audited capacity adjustments, and event-scoped hold inspection. The organizer UI is merged in [frontend PR #47](https://github.com/Olexxee/event-frontend/pull/47) after exact-head frontend CI run #151 passed. Guest-readable catalogue access for PUBLIC + OPEN events is merged in [PR #74](https://github.com/Olexxee/Events/pull/74) after exact-head CI run #641 passed. Public ticket selection preview is merged in [frontend PR #48](https://github.com/Olexxee/event-frontend/pull/48) after exact-head frontend CI run #153 passed. The next slice is Commerce order/reservation orchestration under [docs/COMMERCE_ORCHESTRATION_DESIGN.md](docs/COMMERCE_ORCHESTRATION_DESIGN.md); no holds, checkout or payment UI is exposed until the complete saga is ready. Ticket issuance, transfers, QR admission, entitlements, and refund consequences remain dependent follow-up slices.
7. **Vybe design and implementation:** the next product-design priority. Define the complete experiences marketplace, inventory models, reservations, provider operations, fulfilment, cancellation/refund boundaries, and integration contracts before schema or code changes.
8. **Independent Payments platform:** design and implement Payments as a reusable platform capability with provider adapters, payment intents/attempts, verification, webhooks, refunds, and stable contracts. Events, Ticketing, Vybe, and future modules integrate through those contracts; they do not own payment execution or payment-provider logic. Finance/ledger/settlement remains a separately governed financial domain.
9. **Connect:** opt-in event-specific profiles, mutual introductions, blocking, reporting, and moderation.
10. **Hardening and launch:** security, privacy, compliance review, payment-provider approval, operational testing, observability, and launch readiness.

**Identity production-readiness gaps:** login rate limiting/abuse controls, email and phone verification, password reset/change, MFA/account recovery, user-visible session/device management, and PostgreSQL-backed concurrency tests still require implementation and review. The current identity foundation is not yet a complete production authentication program.

Do not start with every module at once. The financial and inventory foundations must be correct before expanding into hospitality and Connect.

## 18. Open decisions register

The following items are not yet approved and must be resolved during product discovery.

### Commercial and financial

- Whether organizers are charged per enabled module, through subscriptions/entitlements, or through a combination
- Which modules and capabilities are included in each future commercial package
- Whether and how customers, organizers, and providers are charged for specific transactions
- Any fee/commission calculation bases, rates, caps, exemptions, and category variations
- Processor-fee allocation
- Tax/accounting treatment
- Exact organizer settlement milestone percentages, dates, reserve amounts, release conditions, and approval rules within the confirmed milestone-release model
- Partner settlement timing
- Who bears refund costs after a supplier/organizer has been paid
- Chargeback and negative-balance recovery policy
- Whether complimentary tickets, promotional discounts, and no-charge transactions affect future commercial calculations

### Ticketing and event operations

- Ticket issuance/fulfilment integration, ticket transfers, QR admission/re-entry, entitlement redemption, and refund consequence workflows remain to be implemented under the approved [Ticketing & Admission design](docs/TICKETING_ADMISSION_DESIGN.md)
- Commerce, payment-provider, refund execution, ledger, and settlement design decisions remain separate
- Event postponement and material-change options beyond the approved Event marketplace requirements

### Vybe — experiences marketplace

The Vybe marketplace model, provider governance, catalogue, inventory archetypes, booking lifecycles, fulfilment boundaries, Payments/Commerce contracts, and unresolved decisions are consolidated in [docs/VYBE_DESIGN.md](docs/VYBE_DESIGN.md). **Staged catalogue rollout (VYBE-001), risk-based category-scoped provider approval (VYBE-008), strict external inventory certification (VYBE-009), and the 10-minute default Vybe hold duration (VYBE-010) are approved.** External inventory is instant-bookable only with fresh availability, atomic holds/reservations, idempotent operations, reliable confirmation/cancellation outcomes, and reconciliation; read-only availability never qualifies. Providers meet a light baseline for identity/contact, organization authority, service scope, inventory-supply authority, and terms acceptance; additional evidence is required only where category risk or law demands it. Provider Foundation and Catalogue Foundation are merged. The Vybe Inventory Foundation design gate is merged in [PR #18](https://github.com/Olexxee/Events/pull/18), and quantity-pool inventory is implemented in [PR #19](https://github.com/Olexxee/Events/pull/19). Quantity pools support provider-evidenced platform allocations, atomic holds, synchronous expiry, idempotency, and PostgreSQL concurrency protection. Time-slot provider setup, capacity-session holds, and exclusive-resource holds are implemented in PRs #24, #26, and the current exclusive-resource implementation PR. Booking lifecycle remains a separate design gate; room-night inventory remains separate. The time-slot design gate is approved in [Section 19 of docs/VYBE_DESIGN.md](docs/VYBE_DESIGN.md#19-time-slot-inventory-design-gate-vybe-011); its proposed PostgreSQL/Prisma schema and staged implementation plan are in [Section 20](docs/VYBE_DESIGN.md#20-time-slot-physical-schema-and-implementation-plan-vybe-012).

Open decisions include unused hotel allocation release, category-specific cancellation windows, provider-confirmation payment treatment, event-cancellation response deadlines, refund liability after settlement, booking amendments, and launch prominence for standalone versus event-linked discovery. Room-category/quantity selection is the default; specific-room selection is an explicit optional offering model.

### Connect and safety

- Profile fields and visibility controls
- Whether post-match messaging is included in the first release
- Age/identity verification provider and process
- Moderation and incident-response staffing
- Data retention and deletion schedule
- Legal review of the final Connect feature set

### Technology and operations

- Final stack confirmation
- Hosting and background-job strategy
- Payment-provider approval and settlement configuration
- Notification channels
- Analytics and reporting requirements
- Backup, disaster recovery, and operational support expectations

## 19. Domain model and technical design

The conceptual entity relationship model, domain ownership map, principal data dictionary, integrity constraints, cross-domain event contracts, Prisma design constraints, and schema review gates are maintained in [docs/DOMAIN_MODEL.md](docs/DOMAIN_MODEL.md).

That document is design-only. It does not authorize a Prisma schema, migrations, or application implementation. The root README remains the product decision source of truth; the domain model expands the approved requirements and identifies unresolved design dependencies.

## 20. Product acceptance principles

A release should not be considered production-ready unless:

- Payment callbacks and webhooks are authenticated and idempotent.
- No ticket or room can be oversold under concurrent checkout.
- No ticket is issued before verified payment.
- Refunds and reversals reconcile against the original transaction.
- Platform and organizer financial positions are auditable.
- Restricted venue details are not publicly exposed.
- Organizer, staff, and partner permissions are tested.
- Connect is opt-in, event-scoped, and supports blocking/reporting/withdrawal.
- Material event changes notify affected customers and invoke the applicable policy.
- Privacy, safety, legal, and payment-provider reviews are completed for the actual launch model.

---

**Naming decision:** Vybe is the approved customer-facing brand for experiences and bookings. Hospitality remains a descriptive/internal term where useful; it is not the product brand. The marketplace design is documented in [docs/VYBE_DESIGN.md](docs/VYBE_DESIGN.md); Vybe branding and staged catalogue rollout are approved, while remaining product decisions require explicit approval before implementation.

**Document status:** Initial product blueprint. Confirmed decisions are recorded in Section 2. Recommendations and unresolved questions are explicitly marked throughout. Update this document as business decisions are made; do not silently convert proposals into approved requirements.

## Vybe accommodation inventory decision (VYBE-013)

Unused room-category inventory allocated to Vybe may return to the provider's independent sales channels only at a provider-agreed release cutoff recorded for that allocation. The provider cannot reclaim quantities covered by active holds or confirmed bookings. A missing cutoff means the allocation is not bookable; no universal default is assumed. The full design gate and PostgreSQL verification requirements are in [docs/VYBE_DESIGN.md](docs/VYBE_DESIGN.md), Section 21. This decision authorizes design review only, not schema or implementation.

**Accommodation physical schema review:** VYBE-014 is documented in [Section 22 of docs/VYBE_DESIGN.md](docs/VYBE_DESIGN.md#22-accommodation-physical-schema-review-and-implementation-plan-vybe-014). The recommended model uses property/room-category records, allocation-night lots with provider-agreed release cutoffs, lock-only room-night anchors, and atomic multi-night hold details. This remains a design approval gate: no Prisma models or migration are authorized until the physical model is approved.

**Vybe accommodation inventory:** The approved physical model is implemented as Slice A in the Prisma schema and PostgreSQL migration. It establishes property/room-category records, allocation-night lots, lock anchors, hold records, evidence-backed adjustment history, composite ownership constraints and database guards. It does not yet expose accommodation APIs or create customer holds. See [Section 23 of the Vybe design](docs/VYBE_DESIGN.md#23-accommodation-room-night-schema-implementation-vybe-014-slice-a).

**Vybe accommodation capacity invariant (VYBE-015):** each room category records a provider-evidenced physical unit count. PostgreSQL enforces that the sum of all active/paused allocation lots for a category and local stay date cannot exceed that count. Unknown physical capacity cannot be allocated, and capacity cannot be reduced below existing allocation totals. See [Section 24 of the Vybe design](docs/VYBE_DESIGN.md#24-category-level-physical-room-capacity-guard-vybe-015). This schema guard is required before accommodation provider supply workflows.

**Vybe accommodation provider supply (VYBE-016):** provider-owned property and room-category setup, evidence-backed physical capacity, category/night allocation lots, append-only adjustments, and cutoff-governed allocation release are implemented in Slice B. Supply setup requires active category-scoped accommodation approval and approved location; global category activation remains a separate booking gate. Public discovery also suppresses published accommodation offerings until future room-night supply has been allocated. See [Section 25 of the Vybe design](docs/VYBE_DESIGN.md#25-accommodation-provider-supply-management-vybe-016-slice-b).

**Vybe accommodation availability and holds (VYBE-017):** public availability is calculated across every requested local stay night and every eligible allocation lot. Customers can create idempotent, all-or-nothing 10-minute holds (policy-bounded 60–1800 seconds), inspect/release their own holds, and expired holds are synchronously cleaned before inventory-changing operations. PostgreSQL enforces complete per-night quantities and immutable hold snapshots; hold expiry can be shortened but never extended. Holds are not bookings and do not collect payment. See [Section 26 of the Vybe design](docs/VYBE_DESIGN.md#26-accommodation-availability-and-atomic-holds-vybe-017-slice-c).


## Domain media attachments

The shared Cloudinary upload pipeline is integrated with domain-owned attachment records for Event covers/galleries, Vybe offering galleries and organization branding. Upload and attachment authorization are separate. See [Shared Media design](docs/SHARED_MEDIA_DESIGN.md) for endpoints, role constraints, persistence and remaining frontend work.
