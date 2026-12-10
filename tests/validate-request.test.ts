import express from "express";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { errorHandler } from "../src/shared/middleware/error-handler.js";
import { validateRequest } from "../src/shared/middleware/validate-request.js";
import {
  eventIdSchema,
  publicEventsQuerySchema
} from "../src/modules/events/events.validators.js";
import {
  getAccommodationAvailabilitySchema
} from "../src/modules/vybe-accommodation/vybe-accommodation.validators.js";
import {
  getVybeTimeSlotAvailabilitySchema
} from "../src/modules/vybe-time-slots/vybe-time-slots.validators.js";

const eventId = "f1d7d7f0-cb90-4f4b-8f86-4e6a0c4b0a01";

describe("request validation middleware", () => {
  it("accepts event discovery GET without a body", async () => {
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

  it("accepts Vybe time-slot availability GET without a body", async () => {
    const app = express();
    app.use(express.json());
    app.get(
      "/vybe/time-slots/:occurrenceId/availability",
      validateRequest(getVybeTimeSlotAvailabilitySchema),
      (_req, res) => res.status(200).json({ success: true })
    );
    app.use(errorHandler);

    const response = await request(app).get(
      `/vybe/time-slots/${eventId}/availability`
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true });
  });

  it("accepts Vybe accommodation availability GET without a body", async () => {
    const app = express();
    app.use(express.json());
    app.get(
      "/vybe/accommodation/room-categories/:roomCategoryId/availability",
      validateRequest(getAccommodationAvailabilitySchema),
      (_req, res) => res.status(200).json({ success: true })
    );
    app.use(errorHandler);

    const query = new URLSearchParams({
      checkInDate: "2027-04-10",
      checkOutDate: "2027-04-11",
      roomQuantity: "1"
    }).toString();
    const response = await request(app).get(
      `/vybe/accommodation/room-categories/${eventId}/availability?${query}`
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true });
  });

  it("accepts event detail GET without a body", async () => {
    const app = express();
    app.use(express.json());
    app.get(
      "/events/:id",
      validateRequest(eventIdSchema),
      (_req, res) => res.status(200).json({ success: true })
    );
    app.use(errorHandler);

    const response = await request(app).get(`/events/${eventId}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true });
  });
});
