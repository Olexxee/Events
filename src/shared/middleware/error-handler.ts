import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { createLogger } from "../../infrastructure/logging/logger.js";
import { AppError } from "../errors/app-error.js";

const logger = createLogger(process.env.LOG_LEVEL ?? "info");

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  req,
  res,
  _next
) => {
  void _next;

  if (error instanceof ZodError) {
    return res.status(400).json({
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed",
        details: error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message
        }))
      }
    });
  }

  if (error instanceof AppError) {
    if (error.statusCode >= 500) {
      logger.error(
        {
          err: error,
          requestId: res.locals.requestId,
          method: req.method,
          path: req.path,
          statusCode: error.statusCode,
          code: error.code
        },
        "Request failed"
      );
    }

    return res.status(error.statusCode).json({
      success: false,
      error: {
        code: error.code,
        message: error.message,
        details: error.details
      }
    });
  }

  logger.error(
    {
      err: error,
      requestId: res.locals.requestId,
      method: req.method,
      path: req.path,
      statusCode: 500
    },
    "Unhandled request error"
  );

  return res.status(500).json({
    success: false,
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected error occurred",
      details: []
    }
  });
};
