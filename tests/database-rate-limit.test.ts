import type { Request, Response } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { consumeRateLimitToken } from "../src/shared/security/rate-limit.db.js";
import { databaseRateLimit } from "../src/shared/middleware/database-rate-limit.js";

vi.mock("../src/shared/security/rate-limit.db.js", () => ({
  consumeRateLimitToken: vi.fn()
}));

const consume = vi.mocked(consumeRateLimitToken);

afterEach(() => {
  vi.clearAllMocks();
});

function createRequest() {
  return { auth: { subjectId: "rate-limit-test-user" } } as unknown as Request;
}

function createResponse() {
  return { setHeader: vi.fn() } as unknown as Response;
}

describe("database rate-limit middleware", () => {
  it("sets standard rate-limit headers for an allowed request", async () => {
    consume.mockResolvedValue({ allowed: true, tokensRemaining: 9 });
    const middleware = databaseRateLimit({
      scope: "private-upload-test",
      limit: 10,
      windowMs: 60 * 60 * 1000,
      message: "Upload limit exceeded"
    });
    const req = createRequest();
    const res = createResponse();
    const next = vi.fn();

    await middleware(req, res, next);

    expect(consume).toHaveBeenCalledWith(
      expect.objectContaining({
        keyHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        limit: 10,
        windowMs: 60 * 60 * 1000
      })
    );
    expect(res.setHeader).toHaveBeenCalledWith("RateLimit-Limit", "10");
    expect(res.setHeader).toHaveBeenCalledWith("RateLimit-Remaining", "9");
    expect(res.setHeader).toHaveBeenCalledWith("RateLimit-Reset", "360");
    expect(next).toHaveBeenCalledWith();
  });

  it("returns 429 and Retry-After when the token bucket is empty", async () => {
    consume.mockResolvedValue({ allowed: false, tokensRemaining: 0.5 });
    const middleware = databaseRateLimit({
      scope: "private-upload-test",
      limit: 10,
      windowMs: 60 * 60 * 1000,
      message: "Upload limit exceeded"
    });
    const req = createRequest();
    const res = createResponse();
    const next = vi.fn();

    await middleware(req, res, next);

    expect(res.setHeader).toHaveBeenCalledWith("RateLimit-Remaining", "0");
    expect(res.setHeader).toHaveBeenCalledWith("Retry-After", "180");
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "RATE_LIMIT_EXCEEDED",
        statusCode: 429
      })
    );
  });

  it("fails closed when the shared rate-limit store is unavailable", async () => {
    consume.mockRejectedValue(new Error("database unavailable"));
    const middleware = databaseRateLimit({
      scope: "private-upload-test",
      limit: 10,
      windowMs: 60 * 60 * 1000,
      message: "Upload limit exceeded"
    });
    const req = createRequest();
    const res = createResponse();
    const next = vi.fn();

    await middleware(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(res.setHeader).not.toHaveBeenCalled();
  });
});
