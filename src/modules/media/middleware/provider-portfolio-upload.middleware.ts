import multer from "multer";
import type { RequestHandler } from "express";
import { AppError } from "../../../shared/errors/app-error.js";

const parser = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 12 * 1024 * 1024,
    files: 1,
    fields: 5,
    parts: 6,
    fieldNameSize: 80,
    fieldSize: 1024
  },
  fileFilter: (_req, file, callback) => {
    const allowed = new Set([
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/avif",
      "application/octet-stream"
    ]);
    if (!allowed.has(file.mimetype)) {
      return callback(
        new AppError(
          "PROVIDER_PORTFOLIO_IMAGE_TYPE_NOT_ALLOWED",
          "Only JPEG, PNG, WebP and AVIF images are accepted",
          415
        )
      );
    }
    return callback(null, true);
  }
}).single("file");

export const providerPortfolioUploadMiddleware: RequestHandler = (
  req,
  res,
  next
) => {
  parser(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === "LIMIT_FILE_SIZE";
      return next(
        new AppError(
          tooLarge
            ? "PROVIDER_PORTFOLIO_IMAGE_TOO_LARGE"
            : "PROVIDER_PORTFOLIO_UPLOAD_INVALID",
          tooLarge
            ? "Provider portfolio images must not exceed 12 MiB"
            : "The portfolio upload exceeds the allowed limits",
          tooLarge ? 413 : 400
        )
      );
    }
    if (error) return next(error);
    if (!req.file) {
      return next(
        new AppError(
          "PROVIDER_PORTFOLIO_IMAGE_REQUIRED",
          "A portfolio image is required",
          400
        )
      );
    }
    return next();
  });
};
