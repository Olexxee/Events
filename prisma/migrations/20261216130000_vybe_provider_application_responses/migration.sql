CREATE TABLE "vybe_provider_application_responses" (
  "id" UUID NOT NULL,
  "application_id" UUID NOT NULL,
  "author_user_id" UUID NOT NULL,
  "message" VARCHAR(3000) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vybe_provider_application_responses_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vybe_provider_application_responses_application_fkey"
    FOREIGN KEY ("application_id") REFERENCES "vybe_provider_applications"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vybe_provider_application_responses_author_fkey"
    FOREIGN KEY ("author_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vybe_provider_application_responses_message_check"
    CHECK (length(btrim("message")) BETWEEN 20 AND 3000)
);

CREATE INDEX "vybe_provider_application_responses_application_created_idx"
  ON "vybe_provider_application_responses"("application_id", "created_at");
CREATE INDEX "vybe_provider_application_responses_author_created_idx"
  ON "vybe_provider_application_responses"("author_user_id", "created_at");
