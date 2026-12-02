import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decryptInvitationToken,
  encryptInvitationToken
} from "../src/modules/event-access/event-access.token-crypto.js";

describe("event invitation token encryption", () => {
  beforeEach(() => {
    vi.stubEnv(
      "EVENT_INVITATION_TOKEN_ENCRYPTION_KEY",
      Buffer.alloc(32, 19).toString("base64")
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("encrypts tokens at rest and decrypts only for the bound invitation", () => {
    const token = "opaque-one-time-invitation-token";
    const invitationId = "e44f73ab-c8e0-4cbb-98f4-944b9b83a5e1";
    const encrypted = encryptInvitationToken(token, invitationId);

    expect(encrypted.ciphertext).not.toBe(token);
    expect(JSON.stringify(encrypted)).not.toContain(token);
    expect(decryptInvitationToken(encrypted, invitationId)).toBe(token);
    expect(() =>
      decryptInvitationToken(
        encrypted,
        "b44f73ab-c8e0-4cbb-98f4-944b9b83a5e1"
      )
    ).toThrowError("Invitation token could not be decrypted");
  });

  it("fails closed when the encryption key is absent or the wrong size", () => {
    vi.stubEnv("EVENT_INVITATION_TOKEN_ENCRYPTION_KEY", "short");

    expect(() =>
      encryptInvitationToken(
        "opaque-token",
        "e44f73ab-c8e0-4cbb-98f4-944b9b83a5e1"
      )
    ).toThrowError("Invitation token encryption is not configured");
  });

  it("rejects malformed encrypted payloads", () => {
    expect(() =>
      decryptInvitationToken(
        { version: 2, algorithm: "A256GCM" },
        "e44f73ab-c8e0-4cbb-98f4-944b9b83a5e1"
      )
    ).toThrowError("Invitation delivery payload is invalid");
  });
});
