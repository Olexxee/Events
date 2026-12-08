import { z } from "zod";

const environmentSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    API_PREFIX: z
      .string()
      .regex(/^\/[a-zA-Z0-9/_-]*$/)
      .default("/api/v1"),
    DATABASE_URL: z
      .string()
      .url()
      .refine(
        (value) =>
          value.startsWith("postgresql://") || value.startsWith("postgres://"),
        "DATABASE_URL must be a valid PostgreSQL connection URL"
      ),
    CORS_ORIGINS: z.string().default("http://localhost:5173"),
    EMAIL_PROVIDER: z.enum(["auto", "smtp", "resend"]).default("auto"),
    RESEND_API_KEY: z.string().min(1).optional(),
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    EVENT_INVITATION_TOKEN_ENCRYPTION_KEY: z.string().min(1).optional(),
    TICKETING_CREDENTIAL_KEYS: z.string().min(1).optional(),
    TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION: z.coerce
      .number()
      .int()
      .positive()
      .optional(),
    OUTBOX_WORKER_ENABLED: z
      .enum(["true", "false"])
      .default("true")
      .transform((value) => value === "true"),
    OUTBOX_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(60000)
      .default(5000),
    COMMERCE_RESERVATION_WORKER_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
    COMMERCE_RESERVATION_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(60000)
      .default(5000),
    COMMERCE_RESERVATION_BATCH_SIZE: z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(10),
    COMMERCE_RESERVATION_LEASE_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(600)
      .default(90),
    EMAIL_FROM: z.string().min(3).default("Events <no-reply@example.com>"),
    FRONTEND_URL: z.string().url().default("http://localhost:5173"),
    EMAIL_VERIFICATION_TOKEN_TTL_MINUTES: z.coerce
      .number()
      .int()
      .min(5)
      .max(1440)
      .default(30),
    PASSWORD_RESET_TOKEN_TTL_MINUTES: z.coerce
      .number()
      .int()
      .min(5)
      .max(120)
      .default(30),
    IDENTITY_EMAIL_RATE_LIMIT_PER_HOUR: z.coerce
      .number()
      .int()
      .min(1)
      .max(20)
      .default(3),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info")
  })
  .superRefine((value, context) => {
    if (Boolean(value.SMTP_USER) !== Boolean(value.SMTP_PASSWORD)) {
      context.addIssue({
        code: "custom",
        path: ["SMTP_PASSWORD"],
        message: "SMTP_USER and SMTP_PASSWORD must be configured together"
      });
    }
    if (value.EMAIL_PROVIDER === "smtp" && !value.SMTP_HOST) {
      context.addIssue({
        code: "custom",
        path: ["SMTP_HOST"],
        message: "SMTP_HOST is required when EMAIL_PROVIDER=smtp"
      });
    }
    if (value.EMAIL_PROVIDER === "resend" && !value.RESEND_API_KEY) {
      context.addIssue({
        code: "custom",
        path: ["RESEND_API_KEY"],
        message: "RESEND_API_KEY is required when EMAIL_PROVIDER=resend"
      });
    }
  });

export type Environment = z.infer<typeof environmentSchema>;

export function loadEnvironment(
  source: NodeJS.ProcessEnv = process.env
): Environment {
  const result = environmentSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message
    }));
    throw new Error(
      `Invalid environment configuration: ${JSON.stringify(details)}`
    );
  }
  return result.data;
}
