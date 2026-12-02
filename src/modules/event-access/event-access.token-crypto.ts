import {
  createCipheriv,
  createDecipheriv,
  randomBytes
} from "node:crypto";
import { AppError } from "../../shared/errors/app-error.js";

export interface EncryptedInvitationToken {
  version: 1;
  algorithm: "A256GCM";
  iv: string;
  ciphertext: string;
  authTag: string;
}

function encryptionKey(): Buffer {
  const configured = process.env.EVENT_INVITATION_TOKEN_ENCRYPTION_KEY;
  const key = configured ? Buffer.from(configured, "base64") : Buffer.alloc(0);
  if (key.length !== 32) {
    throw new AppError(
      "INVITATION_TOKEN_ENCRYPTION_NOT_CONFIGURED",
      "Invitation token encryption is not configured",
      503
    );
  }
  return key;
}

export function encryptInvitationToken(
  token: string,
  invitationId: string
): EncryptedInvitationToken {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(`event-invitation:${invitationId}`));
  const ciphertext = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final()
  ]);
  return {
    version: 1,
    algorithm: "A256GCM",
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64")
  };
}

export function decryptInvitationToken(
  value: unknown,
  invitationId: string
): string {
  if (
    !value ||
    typeof value !== "object" ||
    !("version" in value) ||
    !("algorithm" in value) ||
    !("iv" in value) ||
    !("ciphertext" in value) ||
    !("authTag" in value) ||
    value.version !== 1 ||
    value.algorithm !== "A256GCM" ||
    typeof value.iv !== "string" ||
    typeof value.ciphertext !== "string" ||
    typeof value.authTag !== "string"
  ) {
    throw new AppError(
      "INVALID_INVITATION_TOKEN_PAYLOAD",
      "Invitation delivery payload is invalid",
      500
    );
  }

  try {
    const iv = Buffer.from(value.iv, "base64");
    const ciphertext = Buffer.from(value.ciphertext, "base64");
    const authTag = Buffer.from(value.authTag, "base64");
    if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
      throw new Error("Invalid encrypted token dimensions");
    }
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
    decipher.setAAD(Buffer.from(`event-invitation:${invitationId}`));
    decipher.setAuthTag(authTag);
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final()
    ]).toString("utf8");
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      "INVITATION_TOKEN_DECRYPTION_FAILED",
      "Invitation token could not be decrypted",
      500
    );
  }
}
