import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  createSession,
  consumeIdentityActionToken,
  issueIdentityActionToken,
  reserveIdentityEmailRequest
} from "../src/modules/identity/identity.db.js";
import { hashPassword } from "../src/modules/identity/password.service.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Identity email recovery PostgreSQL integration",
  () => {
    beforeAll(async () => {
      await connectDatabase();
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    async function createUser() {
      return prisma.user.create({
        data: { email: `identity-${crypto.randomUUID()}@events.test` }
      });
    }

    it("returns server-derived platform roles and effective permissions from the authenticated identity endpoint", async () => {
      const user = await createUser();
      await prisma.platformRoleAssignment.createMany({
        data: [
          { userId: user.id, role: "SUPPORT" },
          { userId: user.id, role: "PLATFORM_ADMIN" }
        ]
      });
      const session = await createSession({ userId: user.id });
      const app = createApp();

      const response = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${session.accessToken}`);

      expect(response.status).toBe(200);
      expect(response.body.data.user.platformRoles).toEqual(
        expect.arrayContaining(["SUPPORT", "PLATFORM_ADMIN"])
      );
      expect(response.body.data.user.permissions).toEqual(
        expect.arrayContaining([
          "platform:support:read",
          "platform:admin:read",
          "platform:organizers:review"
        ])
      );
      expect(response.body.data.user.permissions).not.toContain(
        "platform:roles:manage"
      );
    });

    it("consumes email verification tokens exactly once under concurrent requests", async () => {
      const user = await createUser();
      const token = await issueIdentityActionToken(
        user.id,
        "EMAIL_VERIFICATION",
        30
      );

      const results = await Promise.all([
        consumeIdentityActionToken(token, "EMAIL_VERIFICATION"),
        consumeIdentityActionToken(token, "EMAIL_VERIFICATION")
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);
      const updated = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { emailVerifiedAt: true }
      });
      expect(updated.emailVerifiedAt).toBeInstanceOf(Date);
      expect(
        await consumeIdentityActionToken(token, "EMAIL_VERIFICATION")
      ).toBe(false);
    });

    it("rejects expired verification tokens", async () => {
      const user = await createUser();
      const token = await issueIdentityActionToken(
        user.id,
        "EMAIL_VERIFICATION",
        0
      );

      expect(
        await consumeIdentityActionToken(token, "EMAIL_VERIFICATION")
      ).toBe(false);
      const unchanged = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { emailVerifiedAt: true }
      });
      expect(unchanged.emailVerifiedAt).toBeNull();
    });

    it("changes the password and revokes all active sessions atomically", async () => {
      const user = await createUser();
      const oldPasswordHash = await hashPassword("old-password-for-test");
      await prisma.passwordCredential.create({
        data: { userId: user.id, passwordHash: oldPasswordHash }
      });
      const firstSession = await createSession({ userId: user.id });
      const secondSession = await createSession({ userId: user.id });
      const token = await issueIdentityActionToken(
        user.id,
        "PASSWORD_RESET",
        30
      );
      const newPasswordHash = await hashPassword("new-password-for-test");

      expect(
        await consumeIdentityActionToken(
          token,
          "PASSWORD_RESET",
          newPasswordHash
        )
      ).toBe(true);
      expect(
        await consumeIdentityActionToken(
          token,
          "PASSWORD_RESET",
          newPasswordHash
        )
      ).toBe(false);

      const credential = await prisma.passwordCredential.findUniqueOrThrow({
        where: { userId: user.id }
      });
      expect(credential.passwordHash).toBe(newPasswordHash);
      expect(credential.passwordHash).not.toBe(oldPasswordHash);

      const sessions = await prisma.session.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: "asc" },
        select: { accessTokenHash: true, revokedAt: true, revokeReason: true }
      });
      expect(sessions).toHaveLength(2);
      expect(
        sessions.every((session) => session.revokedAt instanceof Date)
      ).toBe(true);
      expect(
        sessions.every((session) => session.revokeReason === "password_reset")
      ).toBe(true);
      expect(firstSession.accessToken).toBeTruthy();
      expect(secondSession.accessToken).toBeTruthy();
    });

    it("enforces a persistent per-email and IP request limit", async () => {
      const email = `limit-${crypto.randomUUID()}@events.test`;
      expect(await reserveIdentityEmailRequest(email, "203.0.113.10", 2)).toBe(
        true
      );
      expect(await reserveIdentityEmailRequest(email, "203.0.113.10", 2)).toBe(
        true
      );
      expect(await reserveIdentityEmailRequest(email, "203.0.113.10", 2)).toBe(
        false
      );
      expect(await reserveIdentityEmailRequest(email, "203.0.113.11", 2)).toBe(
        true
      );
    });
  }
);
