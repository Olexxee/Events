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
          "VERIFICATION_MATERIAL_TYPE_NOT_ALLOWED",
          "Only PDF, JPEG and PNG files are accepted",
          415
        )
      );
    }
    return callback(null, true);
  }
}).single("file");

export const verificationMaterialsUploadMiddleware: RequestHandler = (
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
            ? "VERIFICATION_MATERIAL_TOO_LARGE"
            : "VERIFICATION_MATERIAL_UPLOAD_INVALID",
          tooLarge
            ? "Verification Materials files must not exceed 10 MiB"
            : "The upload exceeds the allowed limits",
          tooLarge ? 413 : 400
        )
      );
    }
    if (error) return next(error);
    if (!req.file) {
      return next(
        new AppError(
          "VERIFICATION_MATERIAL_FILE_REQUIRED",
          "A file is required",
          400
        )
      );
    }
    return next();
  });
};
