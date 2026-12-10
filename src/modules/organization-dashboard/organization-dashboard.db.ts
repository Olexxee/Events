import { AppError } from "../../shared/errors/app-error.js";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { getOrganizerAuthorizationState } from "../organizers/organizer-authorization.db.js";

export async function getOrganizationDashboard(input: {
  organizationId: string;
  userId: string;
}) {
  const prisma = getPrismaClient();
  const generatedAt = new Date();

  return prisma.$transaction(async (tx) => {
    const membership = await tx.organizationMembership.findUnique({
      where: {
        organizationId_userId: {
          organizationId: input.organizationId,
          userId: input.userId
        }
      },
      select: {
        role: true,
        status: true,
        organization: {
          select: { id: true, name: true, status: true }
        }
      }
    });

    if (
      !membership ||
      membership.status !== "ACTIVE" ||
      !["OWNER", "ADMIN"].includes(membership.role) ||
      membership.organization.status !== "ACTIVE"
    ) {
      throw new AppError(
        "ORGANIZATION_DASHBOARD_FORBIDDEN",
        "An active organization owner or admin is required",
        403
      );
    }

    const [
      account,
      application,
      authorization,
      draftCount,
      publishedCount,
      upcomingCount
    ] = await Promise.all([
        tx.user.findUnique({
          where: { id: input.userId },
          select: { emailVerifiedAt: true }
        }),
        tx.organizerApplication.findFirst({
          where: { organizationId: input.organizationId },
          orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
          select: { status: true, submittedAt: true, reviewedAt: true }
        }),
        getOrganizerAuthorizationState(tx, input.organizationId),
        tx.event.count({
          where: { organizationId: input.organizationId, status: "DRAFT" }
        }),
        tx.event.count({
          where: { organizationId: input.organizationId, status: "PUBLISHED" }
        }),
        tx.event.count({
          where: {
            organizationId: input.organizationId,
            status: "PUBLISHED",
            schedules: { some: { startsAt: { gt: generatedAt } } }
          }
        })
      ]);

    if (!account) {
      throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
    }

    const emailVerified = Boolean(account.emailVerifiedAt);
    const applicationStatus = application?.status ?? null;
    const authorizationStatus = authorization?.status ?? null;
    const blockingReasons: { code: string; message: string }[] = [];

    if (!emailVerified) {
      blockingReasons.push({
        code: "EMAIL_VERIFICATION_REQUIRED",
        message: "Verify your email address before publishing events."
      });
    }

    if (authorizationStatus === "SUSPENDED") {
      blockingReasons.push({
        code: "ORGANIZER_ACCESS_SUSPENDED",
        message: "Organizer access is suspended."
      });
    } else if (authorizationStatus === "REVOKED") {
      blockingReasons.push({
        code: "ORGANIZER_ACCESS_REVOKED",
        message: "Organizer access has been revoked."
      });
    } else if (authorizationStatus !== "APPROVED") {
      if (!applicationStatus || applicationStatus === "WITHDRAWN") {
        blockingReasons.push({
          code: "ORGANIZER_APPLICATION_REQUIRED",
          message: "Submit an organizer application for this organization."
        });
      } else if (
        ["SUBMITTED", "UNDER_REVIEW", "NEEDS_INFORMATION"].includes(
          applicationStatus
        )
      ) {
        blockingReasons.push({
          code: "ORGANIZER_APPLICATION_PENDING",
          message:
            applicationStatus === "NEEDS_INFORMATION"
              ? "Your organizer application needs more information."
              : "Your organizer application is awaiting a decision."
        });
      } else if (applicationStatus === "REJECTED") {
        blockingReasons.push({
          code: "ORGANIZER_APPLICATION_REJECTED",
          message: "The organizer application was rejected."
        });
      }
    }

    return {
      organization: {
        id: membership.organization.id,
        name: membership.organization.name,
        role: membership.role,
        status: membership.organization.status
      },
      account: { emailVerified },
      organizer: {
        applicationStatus,
        authorizationStatus,
        publishingEligible:
          emailVerified &&
          authorizationStatus === "APPROVED" &&
          membership.organization.status === "ACTIVE",
        blockingReasons
      },
      events: {
        draft: draftCount,
        published: publishedCount,
        upcoming: upcomingCount
      },
      generatedAt: generatedAt.toISOString()
    };
  });
}
