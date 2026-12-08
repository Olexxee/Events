import { afterEach, describe, expect, it } from "vitest";
import {
  createTicketCredential,
  getActiveTicketCredentialKeyVersion,
  verifyTicketCredential
} from "../src/modules/ticketing/ticketing.credentials.js";

const originalKeys = process.env.TICKETING_CREDENTIAL_KEYS;
const originalActiveVersion =
  process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION;

afterEach(() => {
  if (originalKeys === undefined) delete process.env.TICKETING_CREDENTIAL_KEYS;
  else process.env.TICKETING_CREDENTIAL_KEYS = originalKeys;
  if (originalActiveVersion === undefined)
    delete process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION;
  else
    process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION = originalActiveVersion;
});

describe("ticket credential signing", () => {
  const ticket = {
    ticketId: "d5e76c75-91a6-4c72-8f26-9c57f2f004c1",
    eventId: "27f18e82-4e9c-4c62-9d7e-0fd37b860bc4",
    ticketTypeId: "1a72c31a-a5fb-4a4e-b80f-6b3cfa20f9aa",
    unitNumber: 2,
    keyVersion: 1
  };

  it("creates a deterministic credential bound to the ticket and event", () => {
    process.env.TICKETING_CREDENTIAL_KEYS = JSON.stringify({
      "1": Buffer.alloc(32, 41).toString("base64")
    });
    process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION = "1";

    const first = createTicketCredential(ticket);
    expect(first).toBe(createTicketCredential(ticket));
    expect(first.startsWith(`tk.1.${ticket.ticketId}.`)).toBe(true);
    expect(verifyTicketCredential(first, ticket)).toBe(true);
    expect(
      verifyTicketCredential(first, { ...ticket, eventId: "another-event" })
    ).toBe(false);
    expect(verifyTicketCredential(first, { ...ticket, unitNumber: 1 })).toBe(
      false
    );
    expect(verifyTicketCredential(`${first.slice(0, -1)}x`, ticket)).toBe(
      false
    );
  });

  it("supports verification with retained old keys after rotation", () => {
    process.env.TICKETING_CREDENTIAL_KEYS = JSON.stringify({
      "1": Buffer.alloc(32, 41).toString("base64"),
      "2": Buffer.alloc(32, 42).toString("base64")
    });
    process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION = "2";

    const oldCredential = createTicketCredential(ticket);
    expect(getActiveTicketCredentialKeyVersion()).toBe(2);
    expect(verifyTicketCredential(oldCredential, ticket)).toBe(true);
    expect(createTicketCredential({ ...ticket, keyVersion: 2 })).not.toBe(
      oldCredential
    );
  });

  it("fails closed when the requested signing key is unavailable", () => {
    process.env.TICKETING_CREDENTIAL_KEYS = JSON.stringify({
      "2": Buffer.alloc(32, 42).toString("base64")
    });
    process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION = "2";
    expect(() => createTicketCredential(ticket)).toThrow(
      "ticket credential signing key is unavailable"
    );
  });

  it("rejects malformed key material", () => {
    process.env.TICKETING_CREDENTIAL_KEYS = JSON.stringify({ "1": "short" });
    process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION = "1";
    expect(getActiveTicketCredentialKeyVersion).toThrow(
      "Ticket credential keys must be canonical base64-encoded 32-byte values"
    );
  });
});
