import { describe, expect, it } from "vitest";
import { createTicketTypeSchema } from "../src/modules/ticketing/ticketing.validators.js";

const validRequest = {
  params: { eventId: "d9428888-122b-4a0c-a6e3-6bb8cb84a6f2" },
  body: {
    name: "General Admission",
    priceMinor: "250000",
    capacity: 100
  }
};

describe("ticket type request validation", () => {
  it("accepts ordinary integer minor-unit prices", () => {
    expect(createTicketTypeSchema.safeParse(validRequest).success).toBe(true);
  });

  it.each([
    "",
    "-250",
    "+250",
    "2.50",
    " 250",
    "250 ",
    "1234567890123456789"
  ])("rejects invalid minor-unit price %j", (priceMinor) => {
    expect(
      createTicketTypeSchema.safeParse({
        ...validRequest,
        body: { ...validRequest.body, priceMinor }
      }).success
    ).toBe(false);
  });
});
