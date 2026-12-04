import { Prisma } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";

export async function consumeRateLimitToken(input: {
  keyHash: string;
  limit: number;
  windowMs: number;
  now: Date;
  expiresAt: Date;
}): Promise<{ allowed: boolean; tokensRemaining: number }> {
  const windowSeconds = input.windowMs / 1000;
  const prisma = getPrismaClient();
  const availableTokens = Prisma.sql`
    LEAST(
      ${input.limit}::double precision,
      GREATEST(
        0::double precision,
        "api_rate_limit_buckets"."tokens_remaining"
          + GREATEST(
              0::double precision,
              EXTRACT(
                EPOCH FROM (
                  ${input.now}::timestamptz
                  - "api_rate_limit_buckets"."updated_at"
                )
              ) * ${input.limit}::double precision
                / ${windowSeconds}::double precision
            )
      )
    )
  `;

  const rows = await prisma.$queryRaw<
    { tokens_remaining: number; last_allowed: boolean }[]
  >`
    INSERT INTO "api_rate_limit_buckets" (
      "key_hash",
      "tokens_remaining",
      "updated_at",
      "last_allowed",
      "expires_at"
    )
    VALUES (
      ${input.keyHash},
      GREATEST(0, ${input.limit} - 1)::double precision,
      ${input.now},
      TRUE,
      ${input.expiresAt}
    )
    ON CONFLICT ("key_hash") DO UPDATE
    SET
      "tokens_remaining" = CASE
        WHEN ${availableTokens} >= 1
          THEN ${availableTokens} - 1
        ELSE ${availableTokens}
      END,
      "updated_at" = CASE
        WHEN ${availableTokens} >= 1
          THEN EXCLUDED."updated_at"
        ELSE "api_rate_limit_buckets"."updated_at"
      END,
      "last_allowed" = (${availableTokens} >= 1),
      "expires_at" = EXCLUDED."expires_at"
    RETURNING
      "tokens_remaining"::double precision AS "tokens_remaining",
      "last_allowed"
  `;

  await prisma.apiRateLimitBucket.deleteMany({
    where: { expiresAt: { lt: input.now } }
  });

  return {
    allowed: rows[0]?.last_allowed ?? false,
    tokensRemaining: rows[0]?.tokens_remaining ?? 0
  };
}
