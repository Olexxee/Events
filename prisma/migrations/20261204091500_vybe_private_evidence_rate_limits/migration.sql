CREATE TABLE "api_rate_limit_buckets" (
  "key_hash" CHAR(64) NOT NULL,
  "tokens_remaining" DOUBLE PRECISION NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "last_allowed" BOOLEAN NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "api_rate_limit_buckets_pkey" PRIMARY KEY ("key_hash"),
  CONSTRAINT "api_rate_limit_buckets_tokens_nonnegative_check"
    CHECK ("tokens_remaining" >= 0)
);

CREATE INDEX "api_rate_limit_buckets_expires_at_idx"
  ON "api_rate_limit_buckets"("expires_at");
