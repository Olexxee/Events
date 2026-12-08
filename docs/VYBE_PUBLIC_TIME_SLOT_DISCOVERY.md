# Vybe Public Time-Slot Discovery

**Status:** Implemented as a public read-only discovery contract  
**Date:** 2026-12-01

## Endpoint

`GET /api/v1/vybe/offerings/:offeringId/time-slots?from=<ISO-8601>&to=<ISO-8601>&limit=50`

- `offeringId` must be a UUID.
- `from` and `to` must be ISO-8601 timestamps with an explicit UTC offset.
- The interval is half-open: occurrence start time must be greater than or equal to `from` and strictly before `to`.
- `to` must be after `from`.
- A query window cannot exceed 31 days.
- `limit` defaults to 50 and is capped at 100.

## Public response

Returns `data.occurrences` with only:

- `id`
- `inventoryMode` (`CAPACITY` or `EXCLUSIVE`)
- `timezone` (IANA timezone configured by provider)
- `serviceStartsAt` (UTC ISO instant)
- `serviceEndsAt` (UTC ISO instant)

Also returns the normalized query window and applied limit.

## Eligibility and privacy

The service reuses `assertOfferingAvailabilityAccess` before reading occurrences. It therefore enforces published offering status, active provider organization, active category-scoped approval, approved offering location, and active category activation. Only active occurrences belonging to the requested offering are returned.

The response deliberately excludes internal resource-group IDs, resource IDs, provider resource keys, capacity configuration, holds, and occupancy records. Customers can discover a session but cannot enumerate provider assets.

## Availability follow-up

After discovery, clients use:

- Capacity occurrence: `GET /api/v1/vybe/time-slots/:occurrenceId/availability`
- Exclusive-resource occurrence: `GET /api/v1/vybe/time-slots/:occurrenceId/resource-availability`

These are snapshots, not reservations. A future hold request must still perform the existing atomic inventory check. This endpoint does not create or modify holds or bookings.

## Time semantics

The query window is expressed as absolute instants with explicit offsets. Each occurrence retains its provider-supplied IANA timezone for presentation. The backend compares instants, not local wall-clock strings. The customer should display each occurrence in its returned `timezone`; do not silently replace it with the browser timezone.

## Out of scope

- Hold creation or release.
- Booking creation or confirmation.
- Checkout, payment, ticket issuance or admission.
- Accommodation room-night discovery.
