import { sendEmail } from "../../shared/email/email.service.js";

export interface InvitationEmailInput {
  to: string;
  eventTitle: string;
  organizationName: string;
  invitationUrl: string;
  expiresAt: Date;
  timezone: string;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };
    return entities[character] ?? character;
  });
}

export async function sendInvitationEmail(
  input: InvitationEmailInput
): Promise<void> {
  const eventTitle = input.eventTitle.replace(/[\r\n]+/g, " ").trim();
  const organizationName = input.organizationName
    .replace(/[\r\n]+/g, " ")
    .trim();
  const expiry = new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: input.timezone
  }).format(input.expiresAt);
  const safeEventTitle = escapeHtml(eventTitle);
  const safeOrganizationName = escapeHtml(organizationName);
  const safeUrl = escapeHtml(input.invitationUrl);

  await sendEmail({
    to: input.to,
    subject: `You're invited to ${eventTitle}`,
    text: [
      `You have been invited to ${eventTitle}.`,
      `Invitation from: ${organizationName}`,
      `Accept invitation: ${input.invitationUrl}`,
      `This invitation expires on ${expiry} (${input.timezone}).`,
      "If you were not expecting this invitation, you can ignore this email."
    ].join("\n\n"),
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:40px auto;color:#171717"><h1>You're invited</h1><p><strong>${safeOrganizationName}</strong> invited you to <strong>${safeEventTitle}</strong>.</p><p><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;background:#171717;color:#fff;text-decoration:none;border-radius:8px">Review invitation</a></p><p>This invitation expires on ${escapeHtml(expiry)} (${escapeHtml(input.timezone)}).</p><p>If you were not expecting this invitation, you can ignore this email.</p></div>`
  });
}
