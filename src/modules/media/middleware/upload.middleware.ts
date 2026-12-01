import multer from "multer";
import type { RequestHandler } from "express";
import { AppError } from "../../../shared/errors/app-error.js";

const parser = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 100 * 1024 * 1024,
    files: 1,
    fields: 3,
    parts: 4,
    fieldNameSize: 80,
    fieldSize: 1024
  },
  fileFilter: (_req, file, callback) => {
    const allowed = new Set([
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/avif",
      "video/mp4",
      "video/quicktime",
      "video/webm",
      "application/octet-stream"
    ]);
    if (!allowed.has(file.mimetype)) {
      return callback(
        new AppError("MEDIA_TYPE_NOT_ALLOWED", "Unsupported media type", 415)
      );
    }
    return callback(null, true);
  }
}).single("file");

export const uploadMiddleware: RequestHandler = (req, res, next) => {
  parser(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === "LIMIT_FILE_SIZE";
      return next(
        new AppError(
          tooLarge ? "MEDIA_FILE_TOO_LARGE" : "MEDIA_UPLOAD_INVALID",
          tooLarge
            ? "The uploaded file exceeds the 100 MiB request limit"
            : "The multipart upload exceeds the allowed limits",
          tooLarge ? 413 : 400
        )
      );
    }
    if (error) return next(error);
    if (!req.file) {
      return next(
        new AppError("MEDIA_FILE_REQUIRED", "A file is required", 400)
      );
    }
    return next();
  });
};
