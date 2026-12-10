import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { getManagedEvent } from "./events.db.js";

export type EventPublishReadinessCheck = {
  code: string;
  ready: boolean;
  message: string;
};

export async function getEventPublishReadiness(
  eventId: string,
  actorUserId: string
) {
  // Reuse the same organization-manager authorization as the managed event API.
  const event = await getManagedEvent(eventId, actorUserId);
  const prisma = getPrismaClient();

  const [actor, approvedApplication] = await Promise.all([
    prisma.user.findUnique({
      where: { id: actorUserId },
      select: { emailVerifiedAt: true }
    }),
    // Approval is durable across later applications; explicit suspension or
    // revocation updates the approved record and removes it from this query.
    prisma.organizerApplication.findFirst({
      where: {
        organizationId: event.organizationId,
        status: "APPROVED"
      },
      select: { id: true }
    })
  ]);

  const scheduleIsValid =
    event.schedules.length > 0 &&
    event.schedules.every((schedule) => schedule.endsAt > schedule.startsAt);
  const venueIsValid = event.format === "ONLINE" || Boolean(event.venue);

  const checks: EventPublishReadinessCheck[] = [
    {
      code: "EMAIL_VERIFICATION_REQUIRED",
      ready: Boolean(actor?.emailVerifiedAt),
      message: actor?.emailVerifiedAt
        ? "Your account email is verified."
        : "Verify your account email before publishing."
    },
    {
      code: "EVENT_NOT_PUBLISHABLE",
      ready: event.status === "DRAFT",
      message:
        event.status === "DRAFT"
          ? "The event is still a draft."
          : "Only draft events can be published."
    },
    {
      code: "ORGANIZER_APPROVAL_REQUIRED",
      ready: Boolean(approvedApplication),
      message: approvedApplication
        ? "The organization has an approved organizer application."
        : "The organization needs an approved organizer application."
    },
    {
      code: "EVENT_MODERATION_BLOCKED",
      ready: event.moderationStatus === "CLEAR",
      message:
        event.moderationStatus === "CLEAR"
          ? "Platform moderation has cleared this event."
          : "Platform moderation must clear this event before publishing."
    },
    {
      code: "EVENT_SCHEDULE_INVALID",
      ready: scheduleIsValid,
      message: scheduleIsValid
        ? "At least one valid schedule is configured."
        : "Add at least one schedule and ensure every end time follows its start time."
    },
    {
      code: "EVENT_VENUE_REQUIRED",
      ready: venueIsValid,
      message: venueIsValid
        ? "The event format has the required venue configuration."
        : "In-person and hybrid events require a venue."
    }
  ];

  return {
    eventId: event.id,
    canPublish: checks.every((check) => check.ready),
    checks,
    generatedAt: new Date().toISOString()
  };
}
