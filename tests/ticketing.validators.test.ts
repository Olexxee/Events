import { describe, expect, it } from "vitest";
import { requiresInvitationGrantSource } from "../src/modules/ticketing/ticketing.access.js";
import { createTicketTypeSchema } from "../src/modules/ticketing/ticketing.validators.js";

const eventId = "7a9a4f9a-8e4a-4b68-9a35-1f95e0f84f6b";

function ticketTypePayload(priceMinor: string) {
  return {
    params: { eventId },
    body: {
      name: "General Admission",
      priceMinor,
      capacity: 100
    }
  };
}

describe("ticketing request validation", () => {
  it.each(["0", "1", "250000", "999999999999999999"])(
    "accepts numeric minor-unit price %s",
    (priceMinor) => {
      expect(
        createTicketTypeSchema.safeParse(ticketTypePayload(priceMinor)).success
      ).toBe(true);
    }
  );

  it.each([
    "",
    "-1",
    "+1",
    "1.00",
    " 250000",
    "250000 ",
    "1000000000000000000",
    "\\\\d250"
  ])("rejects invalid minor-unit price %j", (priceMinor) => {
    expect(
      createTicketTypeSchema.safeParse(ticketTypePayload(priceMinor)).success
    ).toBe(false);
  });
});

describe("ticketing invitation grant-source eligibility", () => {
  it.each([
    ["PUBLIC", "OPEN", false],
    ["INVITATION_ONLY", "OPEN", true],
    ["PUBLIC", "APPROVAL_REQUIRED", false],
    ["PUBLIC", "INVITATION_ONLY", true],
    ["INVITATION_ONLY", "APPROVAL_REQUIRED", true],
    ["INVITATION_ONLY", "INVITATION_ONLY", true]
  ] as const)(
    "returns %s / %s => %s",
    (visibility, accessPolicy, expected) => {
      expect(
        requiresInvitationGrantSource({ visibility, accessPolicy })
      ).toBe(expected);
    }
  );
});
