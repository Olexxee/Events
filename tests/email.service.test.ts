import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sendMail, close, createTransport } = vi.hoisted(() => ({
  sendMail: vi.fn(),
  close: vi.fn(),
  createTransport: vi.fn()
}));

vi.mock("nodemailer", () => ({
  default: { createTransport }
}));

import {
  closeEmailTransport,
  EmailDeliveryError,
  sendEmail
} from "../src/shared/email/email.service.js";

describe("shared email service", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("EMAIL_FROM", "Events <mail@events.test>");
    vi.stubEnv("EMAIL_PROVIDER", "smtp");
    vi.stubEnv("SMTP_HOST", "smtp.events.test");
    vi.stubEnv("SMTP_PORT", "587");
    vi.stubEnv("SMTP_SECURE", "false");
    vi.stubEnv("SMTP_USER", "mailer");
    vi.stubEnv("SMTP_PASSWORD", "smtp-secret");
    createTransport.mockReturnValue({ sendMail, close });
    sendMail.mockResolvedValue({ messageId: "test-message-id" });
  });

  afterEach(() => {
    closeEmailTransport();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sends through Nodemailer SMTP with the configured sender", async () => {
    await sendEmail({
      to: "person@example.test",
      subject: "Test message",
      text: "Plain text body",
      html: "<p>HTML body</p>"
    });

    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "smtp.events.test",
        port: 587,
        secure: false,
        auth: { user: "mailer", pass: "smtp-secret" },
        pool: true
      })
    );
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "Events <mail@events.test>",
        to: "person@example.test",
        subject: "Test message",
        text: "Plain text body",
        html: "<p>HTML body</p>"
      })
    );
  });

  it("prefers Resend in auto mode when both Resend and SMTP are configured", async () => {
    vi.stubEnv("EMAIL_PROVIDER", "auto");
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);

    await sendEmail({
      to: "person@example.test",
      subject: "Preferred provider",
      text: "Plain text body",
      html: "<p>HTML body</p>"
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({ method: "POST" })
    );
    expect(createTransport).not.toHaveBeenCalled();
  });

  it("uses Resend in auto mode when SMTP is not configured", async () => {
    vi.stubEnv("EMAIL_PROVIDER", "auto");
    vi.stubEnv("SMTP_HOST", "");
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);

    await sendEmail({
      to: "person@example.test",
      subject: "Fallback message",
      text: "Plain text body",
      html: "<p>HTML body</p>"
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer re_test_key"
        })
      })
    );
    expect(createTransport).not.toHaveBeenCalled();
  });

  it("falls back to SMTP in auto mode when Resend is not configured", async () => {
    vi.stubEnv("EMAIL_PROVIDER", "auto");
    vi.stubEnv("RESEND_API_KEY", "");

    await sendEmail({
      to: "person@example.test",
      subject: "SMTP fallback",
      text: "Plain text body",
      html: "<p>HTML body</p>"
    });

    expect(createTransport).toHaveBeenCalled();
    expect(sendMail).toHaveBeenCalled();
  });

  it("rejects partial SMTP credentials without leaking the secret", async () => {
    vi.stubEnv("SMTP_PASSWORD", "");

    await expect(
      sendEmail({
        to: "person@example.test",
        subject: "Invalid config",
        text: "text",
        html: "<p>text</p>"
      })
    ).rejects.toMatchObject({
      name: "EmailDeliveryError",
      code: "SMTP_CONFIGURATION_INVALID"
    });
  });

  it("fails clearly when no email provider is configured", async () => {
    vi.stubEnv("EMAIL_PROVIDER", "auto");
    vi.stubEnv("SMTP_HOST", "");
    vi.stubEnv("RESEND_API_KEY", "");

    await expect(
      sendEmail({
        to: "person@example.test",
        subject: "No provider",
        text: "text",
        html: "<p>text</p>"
      })
    ).rejects.toBeInstanceOf(EmailDeliveryError);
  });
});
