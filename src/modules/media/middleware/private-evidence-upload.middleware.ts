import multer from "multer";
import type { RequestHandler } from "express";
import { AppError } from "../../../shared/errors/app-error.js";

const parser = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 1,
    fields: 1,
    parts: 2,
    fieldNameSize: 80,
    fieldSize: 1024
  },
  fileFilter: (_req, file, callback) => {
    const allowed = new Set([
      "application/pdf",
      "image/jpeg",
      "image/png",
      "application/octet-stream"
    ]);
    if (!allowed.has(file.mimetype)) {
      return callback(
        new AppError(
          "PRIVATE_EVIDENCE_TYPE_NOT_ALLOWED",
          "Only PDF, JPEG and PNG evidence files are accepted",
          415
        )
      );
    }
    return callback(null, true);
  }
}).single("file");

export const privateEvidenceUploadMiddleware: RequestHandler = (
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
            ? "PRIVATE_EVIDENCE_TOO_LARGE"
            : "PRIVATE_EVIDENCE_UPLOAD_INVALID",
          tooLarge
            ? "Evidence files must not exceed 10 MiB"
            : "The evidence upload exceeds the allowed limits",
          tooLarge ? 413 : 400
        )
      );
    }
    if (error) return next(error);
    if (!req.file)
      return next(
        new AppError(
          "PRIVATE_EVIDENCE_FILE_REQUIRED",
          "An evidence file is required",
          400
        )
      );
    return next();
  });
};
