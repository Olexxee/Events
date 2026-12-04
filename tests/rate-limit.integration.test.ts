import { createHash } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it
} from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { consumeRateLimitToken } from "../src/shared/security/rate-limit.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();
const keys: string[] = [];

function createKey() {
  const key = createHash("sha256")
    .update(crypto.randomUUID())
    .digest("hex");
  keys.push(key);
  return key;
}

describe.skipIf(!enabled)("Database-backed token bucket rate limits", () => {
  beforeAll(async () => {
    await connectDatabase();
  });

  afterEach(async () => {
    if (keys.length > 0) {
      await prisma.apiRateLimitBucket.deleteMany({
        where: { keyHash: { in: keys } }
      });
      keys.length = 0;
    }
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it(
    "atomically enforces a shared token budget under concurrency",
    async () => {
      const now = new Date();
      const keyHash = createKey();
      const input = {
        keyHash,
        limit: 5,
        windowMs: 60 * 60 * 1000,
        now,
        expiresAt: new Date(now.getTime() + 2 * 60 * 60 * 1000)
      };

      const results = await Promise.all(
        Array.from({ length: 25 }, () => consumeRateLimitToken(input))
      );

      expect(results.filter((result) => result.allowed)).toHaveLength(5);
      expect(results.filter((result) => !result.allowed)).toHaveLength(20);
      expect(
        results
          .filter((result) => result.allowed)
          .map((result) => result.tokensRemaining)
          .sort((a, b) => a - b)
      ).toEqual([0, 1, 2, 3, 4]);
    }
  );

  it(
    "refills continuously instead of resetting at fixed-window boundaries",
    async () => {
      const now = new Date();
      const keyHash = createKey();
      const input = {
        keyHash,
        limit: 2,
        windowMs: 1000,
        now,
        expiresAt: new Date(now.getTime() + 2000)
      };

      const first = await consumeRateLimitToken(input);
      const second = await consumeRateLimitToken(input);
      const third = await consumeRateLimitToken(input);
      const afterRefill = await consumeRateLimitToken({
        ...input,
        now: new Date(now.getTime() + 500)
      });

      expect(first).toMatchObject({ allowed: true, tokensRemaining: 1 });
      expect(second).toMatchObject({ allowed: true, tokensRemaining: 0 });
      expect(third).toMatchObject({ allowed: false, tokensRemaining: 0 });
      expect(afterRefill).toMatchObject({ allowed: true, tokensRemaining: 0 });
    }
  );

  it("removes expired buckets during normal limiter activity", async () => {
    const now = new Date();
    const expiredKey = createKey();
    const activeKey = createKey();
    await prisma.apiRateLimitBucket.create({
      data: {
        keyHash: expiredKey,
        tokensRemaining: 0,
        updatedAt: new Date(now.getTime() - 60_000),
        lastAllowed: false,
        expiresAt: new Date(now.getTime() - 1)
      }
    });

    await consumeRateLimitToken({
      keyHash: activeKey,
      limit: 10,
      windowMs: 60 * 60 * 1000,
      now,
      expiresAt: new Date(now.getTime() + 2 * 60 * 60 * 1000)
    });

    await expect(
      prisma.apiRateLimitBucket.findUnique({ where: { keyHash: expiredKey } })
    ).resolves.toBeNull();
  });
});
