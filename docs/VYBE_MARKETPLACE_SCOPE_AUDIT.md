# Vybe — Broader Marketplace Scope and Category Readiness Audit

**Status:** Product scope expanded; category contracts require design before implementation  
**Verified:** 2026-12-02  
**Parent audit:** [Vybe × Commerce Integration Audit](VYBE_COMMERCE_INTEGRATION_AUDIT.md)

## 1. Product direction

Vybe is the platform's experiences, hospitality and lifestyle marketplace. It is not an accommodation-only module and should not be implemented as a generic product shop.

The catalogue should support both standalone offers and event-associated offers. A provider may sell a single item, a timed service, a capacity-based experience, an exclusive resource, a stay, or a package combining multiple components. Commerce may combine compatible offers in one basket, but each domain retains ownership of its supply and fulfilment.

The category expansion is a product-scope decision. It does **not** mean all categories are launch-ready or that every category should be enabled at once. Launch remains staged and category activation must be gated by operational readiness.

## 2. Catalogue taxonomy

| Category                   | Example offers                                                          | Likely inventory semantics                                                                 | Fulfilment                                                           |
| -------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| Dining and food            | Restaurant meals, chef experiences, tasting menus, catering packages    | Quantity/stock for pre-orders; capacity sessions or exclusive resources for reservations   | Table service, pickup, delivery or event service                     |
| Non-alcoholic beverages    | Water, soft drinks, juices, mocktails, drink bundles                    | Quantity/stock; sometimes event-allocated pools                                            | On-site service, pickup, delivery or table service                   |
| Alcoholic beverages        | Beer, wine, spirits, cocktails, bottle packages                         | Quantity/stock or pre-allocated package inventory                                          | Licensed on-premise service, controlled pickup/delivery where lawful |
| Nightlife and VIP          | VIP tables, lounges, cabanas, bottle-service packages, club experiences | Exclusive resource, capacity session, or a package combining a resource and quantity items | Time-bounded venue access and provider service                       |
| Accommodation              | Hotels, serviced apartments, short stays, room categories               | Dedicated room-category and per-night allocation model                                     | Multi-night stay and provider-assigned physical room                 |
| Wellness and personal care | Spa treatments, massage, grooming, beauty services                      | Time-slot/capacity session or exclusive practitioner/resource                              | Appointment-based service                                            |
| Recreation and activities  | Tours, boat trips, games, classes, excursions, rentals                  | Capacity session, exclusive resource, or quantity pool depending on offer                  | Scheduled or duration-based experience                               |
| Event experiences          | After-parties, backstage experiences, hosted dining, curated packages   | Often a bundle of distinct source commitments; never assume one inventory mode             | Event-linked fulfilment with explicit schedule and access rules      |

Do not encode these examples as an exhaustive enum of every sellable item. Use a controlled category/subcategory taxonomy with versioned configuration and category-specific validation. Providers should not create arbitrary top-level categories.

## 3. Important distinction: offer, inventory and fulfilment

These are separate concepts and must not be collapsed into one category field.

- **Offer:** what the customer is buying, including title, description, inclusions, exclusions, provider, location, schedule, price basis and applicable terms.
- **Inventory:** what is scarce and can be reserved, including quantity, time capacity, a concrete exclusive resource, or accommodation room-night supply.
- **Fulfilment:** how the provider delivers the offer, such as on-site service, table service, appointment, pickup, delivery, admission or overnight stay.

Examples:

- A bottle package may contain a quantity of beverage items **and** reserve a VIP table. It is a composite offer, not just a quantity-pool item.
- A restaurant meal pre-order is not the same as reserving a table. The first consumes item stock; the second reserves time/capacity.
- A spa treatment consumes a practitioner/time slot; it is not a generic quantity pool.
- A hotel room consumes supply for every night in the stay; it is not a time-slot booking.
- An event package may combine a ticket, a table and drinks. Commerce coordinates separate commitments; it must not make Vybe own Ticketing inventory.

## 4. Inventory model fit and gaps

Existing Vybe primitives provide a useful starting point:

- Quantity-pool holds.
- Capacity-session/time-slot holds.
- Exclusive-resource holds.
- Separate accommodation room-category and per-night allocation holds.

However, do not assume these primitives already implement retail stock management.

Before food and beverage pre-orders are enabled, verify or design:

1. Stock-on-hand and available-to-sell semantics, including committed, held, damaged, expired and adjusted quantities where relevant.
2. Variant/unit modelling (e.g. size, serving, bottle volume, pack size) without using free-form JSON as the source of inventory truth.
3. Atomic decrement and release across concurrent orders; idempotent stock adjustments with actor, reason and audit history.
4. Perishable/expiry handling where the provider's operating model requires it.
5. Preparation lead time, service windows, order cut-off, pickup/delivery slots and maximum order quantities.
6. Whether stock is provider-wide, location-specific, event-allocated or tied to a particular service session.
7. Package composition and component-level reservation/compensation when an offer includes multiple inventory sources.

The existing quantity-pool hold can only be reused for these cases after its semantics and invariants are proven to match. Do not relabel a capacity counter as a stock ledger.

## 5. Composite offers and bundles

A package may span multiple inventory owners or inventory modes. Model its components explicitly:

- Component offering/version reference.
- Required quantity or resource commitment.
- Whether the component is mandatory or optional.
- Fulfilment dependency and schedule.
- Cancellation/partial-fulfilment rule.
- Price allocation/snapshot rule for the package.

Commerce should create and coordinate the required reservation groups. Each owning module performs its own atomic hold and conversion. If any mandatory component fails, Commerce compensates successful reservations and records unresolved compensation for reconciliation.

Do not implement a bundle by silently reserving a table when a customer buys drinks, or by silently reserving accommodation when a customer buys an event ticket. The customer-facing inclusions and commitments must be explicit.

## 6. Category-specific policy and compliance

Category eligibility must be enforced server-side at provider approval, offer publication, quote, hold and fulfilment boundaries as appropriate. A frontend badge or provider declaration is not enforcement.

- **Alcohol:** require provider licensing/eligibility evidence, applicable age verification, jurisdiction-aware restrictions, responsible-service rules and controlled fulfilment. Do not expose alcohol to ineligible customers or unsupported delivery/pickup locations. The exact legal requirements and age threshold must be validated for each operating jurisdiction before activation.
- **Food and beverages:** define allergen/information disclosure, preparation/handling responsibility, order cut-offs and fulfilment proof where relevant.
- **Wellness/personal services:** define practitioner qualifications/credentials where required, service scope, customer safety and cancellation/no-show terms.
- **Accommodation:** retain the separate accommodation provider approval, room-category, per-night allocation, guest and stay-policy model.
- **Nightlife/VIP:** define venue entry conditions, service interval, included quantities, guest limits, age restrictions where applicable and event/venue cancellation dependencies.
- **Event-associated offers:** snapshot the linked event and its cancellation/dependency policy. Event cancellation must trigger item-by-item assessment, not automatic blanket cancellation of independent bookings.

Private provider evidence must use a restricted evidence-storage/access contract. Public Cloudinary offering media is not an acceptable store for licenses, identity documents or other private evidence.

## 7. Shared offering contract requirements

Every published offering should resolve to a stable immutable version and provide, at minimum:

- Controlled category and subcategory.
- Provider organization, approved location and applicable operating jurisdiction.
- Offer type: single item, service, reservation, stay or package.
- Fulfilment mode(s) and fulfilment location.
- Price amount, currency, pricing basis and unit; authoritative server-side quote is still a Commerce integration prerequisite.
- Inventory strategy and source reference, where inventory-backed.
- Availability window, lead time and order/booking cut-off.
- Cancellation, no-show, provider cancellation and event-dependency policy snapshots.
- Required provider evidence and customer eligibility rules.
- Publication status distinct from bookability.

Category-specific schemas should validate the fields relevant to each category. Avoid one giant optional-field schema that allows invalid combinations such as an accommodation offer with no stay dates or a timed appointment with no duration/resource.

## 8. Staged activation recommendation

| Stage                     | Scope                                                           | Activation gate                                                                                    |
| ------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 1                         | Existing supported time-slot and exclusive-resource experiences | Provider operations, quote snapshot, trusted Commerce conversion and customer booking journey      |
| 2                         | Quantity-based food and non-alcoholic beverage pre-orders       | Proven stock semantics, variants, order cut-offs, fulfilment modes and food-safety disclosures     |
| 3                         | Nightlife/VIP and explicit drink packages                       | Composite reservation design, venue rules, provider evidence and age/eligibility enforcement       |
| 4                         | Wellness and recreation services                                | Practitioner/resource qualification, schedule and category policy contracts                        |
| 5                         | Accommodation stays                                             | Dedicated stay-booking conversion, multi-night commitment and cancellation design                  |
| Separate gated activation | Alcoholic beverages                                             | Jurisdiction-specific legal review, provider licensing, age verification and controlled fulfilment |

These stages are a recommended dependency order, not a commitment to launch all categories or to activate them on fixed dates. Alcohol is deliberately separately gated; it must not inherit unrestricted behaviour from ordinary catalogue items.

## 9. Required implementation topology

```text
Controlled taxonomy + category policy
                |
                v
Shared offering/version contract
                |
       +--------+---------+
       |                  |
       v                  v
Inventory strategy   Fulfilment contract
       |                  |
       +--------+---------+
                |
                v
Server-side quote + policy snapshot
                |
                v
Vybe hold adapters (source-specific)
                |
                v
Commerce reservation saga
                |
                v
Trusted confirmation + Vybe booking
                |
                v
Provider/customer operations + notifications
```

Parallel work:

- Provider evidence, organization-scoped inventory reads and safe lifecycle operations.
- Category-specific publish-readiness and event-association semantics.
- Customer booking history/detail/cancellation UI after trusted booking APIs exist.
- Provider/platform cancellation policy approval and operations.

Payments remains last. No payment provider, wallet, refund execution, commission or payout work belongs in these slices.

## 10. Decisions and non-goals

**Confirmed direction**

- Vybe covers food, beverages, nightlife, accommodation, wellness, recreation and other bookable experiences/services.
- Offers may be standalone or event-associated.
- Providers own their inventory and fulfilment; Commerce coordinates cross-domain orders.
- Category activation is staged and readiness-gated.
- Payments remains deferred.

**Still requiring product/engineering decisions**

- Whether food/drink stock is managed as provider-wide, location-level or event-allocated inventory.
- Which fulfilment modes are supported in the first food/beverage slice.
- Whether a package is a first-class composite offering or a Commerce-only bundle assembled from existing offers.
- Exact category/subcategory taxonomy and required provider evidence.
- Jurisdiction-specific alcohol eligibility, age verification and delivery restrictions.
- Which non-accommodation categories are in the first staged customer release.

**Explicit non-goals**

- Do not build a generic e-commerce inventory engine by replacing existing category-specific Vybe inventory.
- Do not treat every offer as a bookable appointment.
- Do not assume quantity-pool holds are a complete retail stock ledger.
- Do not let Commerce write Vybe inventory tables.
- Do not implement alcohol sales before compliance controls are defined and verified.
- Do not begin payment integration before free-order reservation and fulfilment work is complete.
