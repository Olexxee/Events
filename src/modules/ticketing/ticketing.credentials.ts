import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "../../shared/errors/app-error.js";

type CredentialKeyring = {
  activeVersion: number;
  keys: Map<number, Buffer>;
};

function readKeyring(): CredentialKeyring {
  const rawKeys = process.env.TICKETING_CREDENTIAL_KEYS;
  const rawActiveVersion = process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION;
  if (!rawKeys || !rawActiveVersion) {
    throw new AppError(
      "TICKETING_CREDENTIAL_KEYRING_UNAVAILABLE",
      "Ticket credential signing is not configured",
      503
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawKeys);
  } catch {
    throw new AppError(
      "TICKETING_CREDENTIAL_KEYRING_INVALID",
      "Ticket credential keyring configuration is invalid",
      500
    );
  }
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    Array.isArray(parsed)
  ) {
    throw new AppError(
      "TICKETING_CREDENTIAL_KEYRING_INVALID",
      "Ticket credential keyring configuration is invalid",
      500
    );
  }

  const keys = new Map<number, Buffer>();
  for (const [versionText, encoded] of Object.entries(parsed)) {
    const version = Number(versionText);
    if (
      !Number.isSafeInteger(version) ||
      version < 1 ||
      typeof encoded !== "string"
    ) {
      throw new AppError(
        "TICKETING_CREDENTIAL_KEYRING_INVALID",
        "Ticket credential keyring configuration is invalid",
        500
      );
    }
    const key = Buffer.from(encoded, "base64");
    if (key.length !== 32 || key.toString("base64") !== encoded) {
      throw new AppError(
        "TICKETING_CREDENTIAL_KEYRING_INVALID",
        "Ticket credential keys must be canonical base64-encoded 32-byte values",
        500
      );
    }
    keys.set(version, key);
  }

  const activeVersion = Number(rawActiveVersion);
  if (
    !Number.isSafeInteger(activeVersion) ||
    activeVersion < 1 ||
    !keys.has(activeVersion)
  ) {
    throw new AppError(
      "TICKETING_CREDENTIAL_KEYRING_INVALID",
      "The active ticket credential key version is unavailable",
      500
    );
  }
  return { activeVersion, keys };
}

function credentialMessage(input: {
  ticketId: string;
  eventId: string;
  ticketTypeId: string;
  unitNumber: number;
}): string {
  return [
    "events-ticket-credential",
    input.ticketId,
    input.eventId,
    input.ticketTypeId,
    String(input.unitNumber)
  ].join(":");
}

export function getActiveTicketCredentialKeyVersion(): number {
  return readKeyring().activeVersion;
}

export function createTicketCredential(input: {
  ticketId: string;
  eventId: string;
  ticketTypeId: string;
  unitNumber: number;
  keyVersion: number;
}): string {
  const key = readKeyring().keys.get(input.keyVersion);
  if (!key) {
    throw new AppError(
      "TICKETING_CREDENTIAL_KEY_UNAVAILABLE",
      "The ticket credential signing key is unavailable",
      503
    );
  }
  const signature = createHmac("sha256", key)
    .update(credentialMessage(input))
    .digest("base64url");
  return `tk.${input.keyVersion}.${input.ticketId}.${signature}`;
}

export function verifyTicketCredential(
  credential: string,
  expected: {
    ticketId: string;
    eventId: string;
    ticketTypeId: string;
    unitNumber: number;
    keyVersion: number;
  }
): boolean {
  const parts = credential.split(".");
  if (
    parts.length !== 4 ||
    parts[0] !== "tk" ||
    Number(parts[1]) !== expected.keyVersion ||
    parts[2] !== expected.ticketId
  ) {
    return false;
  }
  let expectedCredential: string;
  try {
    expectedCredential = createTicketCredential({
      ...expected,
      keyVersion: expected.keyVersion
    });
  } catch {
    return false;
  }
  const supplied = Buffer.from(parts[3]!, "base64url");
  const actual = Buffer.from(expectedCredential.split(".")[3]!, "base64url");
  return supplied.length === actual.length && timingSafeEqual(supplied, actual);
}
