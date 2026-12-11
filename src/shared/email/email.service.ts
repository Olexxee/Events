import nodemailer from "nodemailer";

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export class EmailDeliveryError extends Error {
  constructor(
    readonly code:
      | "EMAIL_PROVIDER_NOT_CONFIGURED"
      | "SMTP_CONFIGURATION_INVALID"
      | "SMTP_DELIVERY_FAILED"
      | "RESEND_DELIVERY_FAILED"
  ) {
    super(code);
    this.name = "EmailDeliveryError";
  }
}

type EmailProvider = "smtp" | "resend";

let smtpTransporter: ReturnType<typeof nodemailer.createTransport> | undefined;

function resolveProvider(): EmailProvider {
  const configured = process.env.EMAIL_PROVIDER ?? "auto";
  if (configured === "smtp") return "smtp";
  if (configured === "resend") return "resend";
  // Prefer the HTTP API when both providers are configured. SMTP remains a fallback.
  if (process.env.RESEND_API_KEY) return "resend";
  if (process.env.SMTP_HOST) return "smtp";
  throw new EmailDeliveryError("EMAIL_PROVIDER_NOT_CONFIGURED");
}

function getSmtpTransporter() {
  if (smtpTransporter) return smtpTransporter;

  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT ?? 587);
  const user = process.env.SMTP_USER;
  const password = process.env.SMTP_PASSWORD;
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new EmailDeliveryError("SMTP_CONFIGURATION_INVALID");
  }
  if (Boolean(user) !== Boolean(password)) {
    throw new EmailDeliveryError("SMTP_CONFIGURATION_INVALID");
  }

  const secureSetting = process.env.SMTP_SECURE;
  const secure =
    secureSetting === undefined ? port === 465 : secureSetting === "true";
  smtpTransporter = nodemailer.createTransport({
    host,
    port,
    secure,
    ...(user && password ? { auth: { user, pass: password } } : {}),
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    pool: true,
    maxConnections: 3,
    maxMessages: 100
  });
  return smtpTransporter;
}

export async function sendEmail(input: SendEmailInput): Promise<void> {
  const provider = resolveProvider();
  const from = process.env.EMAIL_FROM ?? "Events <no-reply@example.com>";

  if (provider === "smtp") {
    try {
      await getSmtpTransporter().sendMail({ ...input, from });
      return;
    } catch (error) {
      if (error instanceof EmailDeliveryError) throw error;
      throw new EmailDeliveryError("SMTP_DELIVERY_FAILED");
    }
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new EmailDeliveryError("EMAIL_PROVIDER_NOT_CONFIGURED");
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ from, ...input, to: [input.to] })
    });
    if (!response.ok) {
      throw new EmailDeliveryError("RESEND_DELIVERY_FAILED");
    }
  } catch (error) {
    if (error instanceof EmailDeliveryError) throw error;
    throw new EmailDeliveryError("RESEND_DELIVERY_FAILED");
  }
}

export function closeEmailTransport(): void {
  smtpTransporter?.close();
  smtpTransporter = undefined;
}
