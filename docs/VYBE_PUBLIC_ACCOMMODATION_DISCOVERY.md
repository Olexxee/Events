# Vybe Public Accommodation Room-Category Discovery

**Status:** Backend implementation in progress  
**Scope:** Public room-category discovery only; no date availability, holds or bookings

## Verified domain constraints

- Each `VybeAccommodationRoomCategory` has a unique `offeringId`; one published accommodation offering maps to one room category.
- The existing public availability endpoint requires a room-category ID:
  `GET /api/v1/vybe/accommodation/room-categories/:roomCategoryId/availability?checkInDate=YYYY-MM-DD&checkOutDate=YYYY-MM-DD&roomQuantity=1`.
- There is no public offering-scoped room-category discovery endpoint today.
- Provider property/category management routes are authenticated and must not be reused for customers.

## New public discovery contract

`GET /api/v1/vybe/accommodation/offerings/:offeringId/room-category`

Success envelope:

```json
{
  "success": true,
  "data": {
    "roomCategory": {
      "id": "uuid",
      "name": "Standard",
      "description": "Optional customer-facing description",
      "maxOccupancy": 2,
      "property": {
        "name": "Property name",
        "city": "Ile-Ife",
        "state": "Osun",
        "country": "Nigeria",
        "timezone": "Africa/Lagos"
      }
    }
  }
}
```

Only customer-safe room and property fields are returned. The response deliberately excludes provider IDs and keys, physical-unit counts, capacity evidence references, allocation lots, per-night quantities, holds and occupancy.

## Eligibility and consistency gates

The public discovery service reuses the accommodation availability eligibility gate and returns not-found/unavailable when any of the following is false:

- A room category exists for the requested offering.
- Room category and property are active.
- Verified physical room capacity and its evidence reference exist.
- The linked offering is published, has a current published version and is actually in the ACCOMMODATION category.
- Current published content still matches the operational room category, maximum occupancy and property location.
- Provider organization is active.
- Provider has a current active ACCOMMODATION approval covering the property's city/state/country.
- ACCOMMODATION category activation is enabled.
- At least one active future room-night allocation exists on or after the property's current local calendar date, with a release cutoff still in the future.
- Property timezone is a valid IANA timezone.

The consistency check matters because a provider may publish a new offering version after creating the operational room category. A stale room-category mapping must not be silently shown as a valid public listing. The future-supply check also mirrors the catalogue gate: a published room category with no secured future Vybe allocation is not a customer-visible accommodation listing.

## Stay-date and timezone rules

Accommodation is not a time-slot occurrence:

- Customer dates are strict local calendar dates in `YYYY-MM-DD`.
- Stay nights use the half-open interval `[checkInDate, checkOutDate)`.
- Check-out date is not a consumed room night.
- Property IANA timezone is returned with the room category and remains the authority for local stay-date interpretation and display.
- Do not convert room-night dates to UTC timestamps or derive them from elapsed 24-hour durations.
- Existing availability calculates the minimum remaining room quantity across every requested night.

## Explicit exclusions

- No availability lookup in this endpoint.
- No room/date selection or date calendar.
- No holds, bookings, checkout, payments, refunds or ticketing.
- No provider inventory or allocation data exposed to customers.

## Acceptance

- A customer can resolve the operational room category from a public offering ID.
- Ineligible or stale room-category mappings fail closed.
- Response fields are allowlisted and contain no provider-only inventory metadata.
- Property timezone is returned as an IANA identifier.
- Validation and PostgreSQL integration tests cover successful discovery and safe field boundaries.
- Prisma validation, migration validation, typecheck, lint, formatting, tests and build pass on the latest PR head.
