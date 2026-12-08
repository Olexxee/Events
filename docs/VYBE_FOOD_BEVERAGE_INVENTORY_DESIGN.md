# Vybe Food & Beverage Inventory — Design Gate

**Status:** Proposed design; no schema or runtime implementation approved  
**Parent:** [Vybe Marketplace Scope Audit](VYBE_MARKETPLACE_SCOPE_AUDIT.md)  
**Related:** [Vybe × Commerce Integration Audit](VYBE_COMMERCE_INTEGRATION_AUDIT.md)

## 1. Executive decision

Do not extend the current one-pool-per-offering counter into a generic retail stock engine.

For the first food and non-alcoholic beverage slice, introduce a small, auditable stock model that is:

- variant-aware;
- location-scoped;
- quantity-based in discrete sellable units;
- concurrency-safe and idempotent;
- integrated with Commerce through Vybe-owned reservation adapters;
- limited initially to provider pickup or on-site service.

Do not activate delivery, variable-weight goods, perishable batch/expiry management, event-specific stock allocation, composite bundles or alcoholic beverages in this first slice. These are separate design gates.

This is a proposed engineering default, not a claim that the product has already approved every operational policy.

## 2. Current implementation facts

The existing `vybe_inventory_pools` model is not sufficient to be treated as a retail stock ledger:

- One pool is unique per offering; it has no sellable variant or fulfilment-location dimension.
- The pool stores `allocatedQuantity` and `committedQuantity`; holds store a positive integer quantity and expiry.
- Allocation history records quantity delta, actor, reason and an `evidenceReference`, but there is no first-class stock movement ledger for receipts, sales, spoilage, damage, quarantine or correction.
- The hold is bound to an offering version, but not to a server-issued price quote or a sellable SKU/variant.
- The current quantity-pool contract does not express unit of measure, pack size, bottle size, serving size or preparation/fulfilment mode.
- The customer availability response reports aggregate offering quantity, not variant-and-location availability.
- The current inventory module has no complete retail stock lifecycle (receive, reserve, commit, fulfil, return, waste, quarantine and reconcile).

The existing pool is useful for simple controlled allocations. It must not be silently reinterpreted as a stock ledger.

## 3. First supported slice

### Included

- Food and non-alcoholic beverages.
- Discrete sellable units: e.g. one bottle, one can, one plate, one pack, one serving.
- Explicit sellable variants where size/pack/serving changes the SKU or price.
- A provider-approved fulfilment location.
- Provider pickup or on-site service/collection.
- Simple availability windows and order cut-off rules.
- Customer quote, short-lived hold, Commerce free-order acceptance, provider fulfilment and cancellation/compensation.

### Excluded

- Alcoholic beverages (separate licensing, age-verification and responsible-service gate).
- Delivery and courier dispatch.
- Variable-weight goods and fractional quantity sales.
- Perishable batch/lot/expiry tracking, temperature-chain evidence and food production planning.
- Event-specific stock pools or channel allocation.
- Multi-component packages (e.g. table + bottle bundle).
- Payment processing, refunds, commissions and payouts.
- A general-purpose POS, procurement or warehouse-management system.

If a provider cannot operate safely within this narrow model, do not force the provider into it. Keep the category disabled or wait for the relevant capability.

## 4. Recommended domain model

The proposed logical model is:

| Concept                     | Responsibility                                                            | Important constraints                                                                                    |
| --------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Sellable variant            | Stable identity of the item customers can select                          | Belongs to an offering; has stable SKU/code, unit label and pack/serving description; immutable identity |
| Variant version reference   | Customer-facing name, description and price terms at a point in time      | Quote references the immutable offering version and selected variant identity                            |
| Fulfilment location         | Provider-approved place where the stock is physically held and fulfilled  | Organization-scoped; cannot be an arbitrary client-supplied location                                     |
| Stock balance               | Current physical and reserved quantity for one variant at one location    | Unique variant + location; non-negative counters; updated under row lock                                 |
| Stock movement              | Immutable record explaining every physical stock change                   | Actor/system, movement type, signed quantity, reason, source reference, timestamp                        |
| Stock reservation           | Short-lived customer claim on variant quantity                            | Customer + idempotency key; variant + location + quantity + expiry; state transitions are conditional    |
| Reservation item allocation | Links Commerce reservation group/order item to the Vybe stock reservation | No direct Commerce writes to stock tables                                                                |

Do not store the source of truth only in JSON. Use relational keys and typed enums for inventory identity and movement type. Optional descriptive attributes may remain in offering-version content.

### Quantity semantics

For the first slice, quantities are integer counts of a declared sellable unit. Examples:

- `1 bottle`;
- `1 can`;
- `1 serving`;
- `1 pack of 6`.

A pack of six is one sellable unit with pack size six; it is not six independent customer-selectable units unless the provider creates a separate variant. Weight-based and fractional quantities are out of scope.

### Availability invariant

For each variant and fulfilment location:

`available = onHand - held - committed - quarantined`

Where:

- `onHand` is the physical sellable count currently recorded at the location;
- `held` is quantity in active, unexpired checkout reservations;
- `committed` is quantity attached to an accepted order awaiting fulfilment;
- `quarantined` is physical stock unavailable for sale due to damage, safety concern or provider review.

All counters must be non-negative and `held + committed + quarantined <= onHand`. The balance row is locked for reservation and stock mutation. A transaction must never make availability negative.

When an order is fulfilled, decrement `onHand` and `committed` atomically and append the corresponding stock movement. When an order is cancelled before fulfilment, release the commitment. Returns must not automatically become sellable stock: a provider must explicitly inspect and restock them through an audited movement.

## 5. State transitions

### Stock reservation

```text
ACTIVE_HOLD --trusted Commerce acceptance--> COMMITTED
ACTIVE_HOLD --customer cancellation/expiry--> RELEASED
COMMITTED --provider fulfilment--> FULFILLED
COMMITTED --authorized pre-fulfilment cancellation--> RELEASED
```

- A hold reserves stock but does not represent a completed sale.
- Only a trusted Commerce adapter may commit a hold after the order is accepted under the agreed free-order flow.
- Browser redirects, client-submitted payment claims or a provider's manual assertion cannot commit a reservation.
- Expiry and cancellation must be conditional/idempotent; only the winning transition releases quantity and emits its event.
- An unresolved cross-module compensation remains durable and visible to reconciliation; do not silently drop the reservation.

### Stock movements

Minimum movement types for the first slice:

- `RECEIPT` — new stock received;
- `ADJUSTMENT_IN` / `ADJUSTMENT_OUT` — audited correction;
- `QUARANTINE` / `RELEASE_QUARANTINE` — move stock into/out of unavailable quarantine;
- `FULFILMENT` — decrement physical on-hand after delivery to customer;
- `RETURN_RESTOCK` — inspected return explicitly approved for resale;
- `WASTE` — spoiled/damaged stock removed from sellable on-hand.

Every movement requires a reason, actor/system identity and immutable reference. Corrections are new movements; historical movements are never edited or deleted.

## 6. Location and event allocation

**First slice:** one or more approved provider locations, with inventory held at the selected location. A customer must select or be assigned a valid fulfilment location before quote/hold.

**Deferred:** event-specific allocation. Do not duplicate physical stock by creating independent event pools that each claim the same units. When event allocation is designed, it must be a sub-allocation of location stock, with a conservation invariant across general-sale and event-reserved channels. Transfers/reallocation must be audited and cannot violate existing holds or commitments.

Provider-wide aggregate availability must not be returned as if every location can fulfil the order.

## 7. Pricing and quote binding

Inventory quantity and price are different sources of truth.

A server-issued quote must bind:

- offering ID and immutable published offering version;
- sellable variant ID/version;
- fulfilment location;
- quantity and declared unit;
- unit amount, currency, pricing basis and line total;
- applicable fulfilment window/cut-off;
- relevant cancellation and fulfilment policy snapshot;
- quote expiry and quote identifier.

The server calculates the total using integer minor currency units and rejects client-supplied price or currency. The hold must reference the quote and match its variant, location, quantity and expiry. A changed price or variant requires a new quote. A quote is not an inventory reservation until a successful hold is created.

## 8. Provider operations and controls

The first provider workspace needs:

1. Create/update sellable variants while preserving immutable published version history.
2. Register and manage approved fulfilment locations.
3. Record receipts and audited stock adjustments.
4. View balances by variant and location.
5. View movement history with cursor pagination and actor/reason metadata.
6. Pause a variant or location without deleting stock history.
7. View active holds and committed orders with privacy-safe identifiers.
8. Mark an accepted order fulfilled using an authorized provider action; the action must be idempotent.

Evidence references must be backed by a private evidence contract or trusted internal record. Do not accept arbitrary URLs as proof and do not expose private evidence references in ordinary provider/customer DTOs.

Permissions must be organization-scoped. OWNER/ADMIN may configure inventory; additional operational roles should be deliberately designed rather than implicitly granted write access. Every mutation is audited.

## 9. Fulfilment and customer contract

For the first slice, show the customer:

- exact variant and unit/pack description;
- selected provider location;
- pickup/on-site service mode;
- available service window and order cut-off;
- quantity, unit price, total and quote expiry;
- allergen/dietary information supplied by the provider, with clear responsibility and disclosure;
- cancellation and no-show terms.

Do not imply that a table is reserved merely because food has been pre-ordered. Table reservations remain a separate capacity/exclusive-resource commitment.

The provider fulfils the order and records completion. Customer confirmation/dispute handling can be added under the central support policy; provider self-attestation must be audited and must not override platform dispute/refund governance.

## 10. Security, correctness and test requirements

Before implementation is considered complete, test:

- simultaneous holds for the final available units; no oversell;
- same idempotency key/same request returns the same active hold;
- same key/different variant, location or quantity is rejected;
- expired/released holds cannot be recommitted;
- cancellation and expiry race; exactly one transition wins;
- duplicate Commerce confirmation and provider fulfilment are idempotent;
- concurrent receipts/adjustments/holds preserve the availability invariant;
- quarantine and waste cannot reduce stock below committed/held quantities;
- provider from another organization cannot inspect or mutate location, balance, movement or reservation;
- client cannot alter price, currency, variant or location after quote;
- a stale offering version or expired quote cannot be held;
- outbox event and audit record are written in the same transaction as each successful state change;
- failed compensation remains retryable and reconcilable.

## 11. Implementation topology

```text
Controlled food/beverage taxonomy + provider approval
                         |
                         v
Offering version + sellable variant + approved location
                         |
                         v
Receipt / stock movement / balance
                         |
                         v
Server quote (variant + location + price + policy)
                         |
                         v
Atomic stock hold
                         |
                         v
Commerce order + durable reservation group
                         |
                         v
Trusted Vybe hold commit
                         |
                         v
Provider fulfilment + stock decrement
                         |
                         v
Customer status + support/dispute path
```

Parallel prerequisites:

- Finish the common Vybe quote snapshot contract.
- Finish private provider evidence and organization-scoped inventory management.
- Define category-specific publish readiness and fulfilment locations.
- Define provider booking/order operations and notification delivery.
- Keep the existing capacity-session, exclusive-resource and accommodation inventory models separate.

## 12. Decisions still requiring product approval

Recommended defaults for the first slice:

1. Non-alcoholic food and beverage only.
2. Provider pickup or on-site service only; no delivery.
3. Discrete sellable units only; no weight-based/fractional quantity.
4. Location-scoped stock; no event-specific allocations in the first slice.
5. No perishable batch/expiry automation in the first slice; providers remain responsible for not listing unsafe/unavailable stock and must have a manual quarantine/waste process.
6. Table reservations are separate from food pre-orders.
7. Composite bundles are deferred; a bottle package + VIP table is not one stock counter.
8. Payments remain deferred; test the free-order trusted acceptance and fulfilment path first.

The category may only activate after provider approval, inventory readiness, quote/hold integration, customer fulfilment disclosure and provider operations all pass. A published offer alone is not proof of bookable stock.
