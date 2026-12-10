import express from "express";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { errorHandler } from "../src/shared/middleware/error-handler.js";
import { validateRequest } from "../src/shared/middleware/validate-request.js";
import {
  eventIdSchema,
  publicEventsQuerySchema
} from "../src/modules/events/events.validators.js";

describe("request validation middleware", () => {
  it("accepts public event discovery GET requests without a body", async () => {
    const app = express();
    app.use(express.json());
    app.get(
      "/events",
      validateRequest(publicEventsQuerySchema),
      (_req, res) => res.status(200).json({ success: true })
    );
    app.use(errorHandler);

    const response = await request(app).get("/events?limit=20");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true });
  });

  it("accepts public event detail GET requests without a body", async () => {
    const app = express();
    app.use(express.json());
    app.get(
      "/events/:id",
      validateRequest(eventIdSchema),
      (_req, res) => res.status(200).json({ success: true })
    );
    app.use(errorHandler);

    const response = await request(app).get(
      "/events/f1d7d7f0-cb90-4f4b-8f86-4e6a0c4b0a01"
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true });
  });
});
