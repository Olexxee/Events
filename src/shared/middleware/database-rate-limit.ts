import { createHash } from "node:crypto";
import type { RequestHandler } from "express";
import { AppError } from "../errors/app-error.js";
import { consumeRateLimitToken } from "../security/rate-limit.db.js";

type DatabaseRateLimitOptions = {
  scope: string;
  limit: number;
  windowMs: number;
  message: string;
};

export function databaseRateLimit(
  options: DatabaseRateLimitOptions
): RequestHandler {
  return async (req, res, next) => {
    try {
      const subjectId = req.auth?.subjectId;
      if (!subjectId) {
        throw new AppError(
          "UNAUTHENTICATED",
          "Authentication is required",
          401
        );
      }

      const now = new Date();
      const keyHash = createHash("sha256")
        .update(`${options.scope}:${subjectId}`)
        .digest("hex");
      const bucket = await consumeRateLimitToken({
        keyHash,
        limit: options.limit,
        windowMs: options.windowMs,
        now,
        expiresAt: new Date(now.getTime() + options.windowMs * 2)
      });

      const resetAfterSeconds = Math.max(
        0,
        Math.ceil(
          ((options.limit - bucket.tokensRemaining) * options.windowMs) /
            options.limit /
            1000
        )
      );
      res.setHeader("RateLimit-Limit", String(options.limit));
      res.setHeader(
        "RateLimit-Remaining",
        String(Math.max(0, Math.floor(bucket.tokensRemaining)))
      );
      res.setHeader("RateLimit-Reset", String(resetAfterSeconds));

      if (!bucket.allowed) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil(
            ((1 - bucket.tokensRemaining) * options.windowMs) /
              options.limit /
              1000
          )
        );
        res.setHeader("Retry-After", String(retryAfterSeconds));
        throw new AppError("RATE_LIMIT_EXCEEDED", options.message, 429);
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export const privateEvidenceUploadRateLimit = databaseRateLimit({
  scope: "vybe-private-evidence-upload",
  limit: 10,
  windowMs: 60 * 60 * 1000,
  message: "Too many private evidence uploads. Try again later."
});

export const verificationMaterialsUploadRateLimit = databaseRateLimit({
  scope: "vybe-verification-materials-upload",
  limit: 10,
  windowMs: 60 * 60 * 1000,
  message: "Too many Verification Materials uploads. Try again later."
});

export const verificationMaterialsDownloadRateLimit = databaseRateLimit({
  scope: "vybe-verification-materials-download",
  limit: 60,
  windowMs: 60 * 60 * 1000,
  message: "Too many Verification Materials downloads. Try again later."
});

export const providerPortfolioUploadRateLimit = databaseRateLimit({
  scope: "vybe-provider-portfolio-upload",
  limit: 10,
  windowMs: 60 * 60 * 1000,
  message: "Too many provider portfolio uploads. Try again later."
});

export const privateEvidenceDownloadRateLimit = databaseRateLimit({
  scope: "vybe-private-evidence-download",
  limit: 60,
  windowMs: 60 * 60 * 1000,
  message: "Too many private evidence downloads. Try again later."
});
