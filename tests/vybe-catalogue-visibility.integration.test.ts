import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Vybe public event visibility API integration",
  () => {
    beforeAll(async () => {
      await connectDatabase();
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    it("enforces association visibility through public list and detail routes", async () => {
      const user = await prisma.user.create({
        data: { email: `vybe-visibility-${crypto.randomUUID()}@events.test` }
      });
      const organization = await prisma.organization.create({
        data: {
          name: "Vybe Visibility Integration",
          slug: `vybe-visibility-${crypto.randomUUID()}`,
          createdById: user.id,
          memberships: {
            create: { userId: user.id, role: "OWNER", status: "ACTIVE" }
          }
        }
      });
      const profile = await prisma.vybeProviderProfile.create({
        data: { organizationId: organization.id }
      });
      const application = await prisma.vybeProviderApplication.create({
        data: {
          organizationId: organization.id,
          applicantUserId: user.id,
          category: "DINING",
          serviceDescription: "Provide managed dining experiences.",
          supplyAuthorityStatement:
            "The organization controls this dining service.",
          supplyAuthorityAttested: true,
          termsVersion: "vybe-provider-v1",
          termsAcceptedAt: new Date(),
          status: "APPROVED",
          reviewedAt: new Date(),
          locations: {
            create: [{ city: "Ibadan", state: "Oyo", country: "Nigeria" }]
          }
        }
      });
      await prisma.vybeProviderApproval.create({
        data: {
          applicationId: application.id,
          providerProfileId: profile.id,
          category: "DINING",
          status: "ACTIVE",
          locations: [{ city: "Ibadan", state: "Oyo", country: "Nigeria" }],
          conditions: [],
          approvedByUserId: user.id
        }
      });
      await prisma.vybeCategoryActivation.upsert({
        where: { category: "DINING" },
        create: { category: "DINING", isActive: true },
        update: { isActive: true }
      });

      const category = await prisma.eventCategory.findUniqueOrThrow({
        where: { slug: "music" },
        select: { id: true }
      });
      const event = await prisma.event.create({
        data: {
          organizationId: organization.id,
          categoryId: category.id,
          title: "Vybe Visibility Public Event",
          slug: `vybe-visibility-event-${crypto.randomUUID()}`,
          summary: "Public event for catalogue visibility integration.",
          description: "Verifies public catalogue event association behavior.",
          format: "IN_PERSON",
          timezone: "Africa/Lagos",
          status: "PUBLISHED",
          visibility: "PUBLIC",
          moderationStatus: "CLEAR",
          publishedAt: new Date()
        }
      });

      async function createPublishedOffering(
        title: string,
        eventAssociation:
          "PROVIDER_WIDE" | "EVENT_SPECIFIC" | "EVENT_ASSOCIATED"
      ) {
        const content = {
          title,
          description: "Published dining offering for visibility integration.",
          location: { city: "Ibadan", state: "Oyo", country: "Nigeria" },
          eventAssociation,
          ...(eventAssociation === "PROVIDER_WIDE"
            ? {}
            : { eventId: event.id }),
          price: { amountMinor: "250000", currency: "NGN", unit: "PER_PERSON" },
          attributes: {
            category: "DINING",
            cuisine: "Nigerian",
            servicePeriods: ["DINNER"],
            minPartySize: 1,
            maxPartySize: 20,
            reservationDurationMinutes: 90
          }
        };
        return prisma.vybeOffering.create({
          data: {
            providerProfileId: profile.id,
            category: "DINING",
            status: "PUBLISHED",
            currentPublishedVersion: 1,
            createdByUserId: user.id,
            versions: {
              create: {
                version: 1,
                status: "PUBLISHED",
                content: content as Prisma.InputJsonValue,
                createdByUserId: user.id,
                publishedAt: new Date()
              }
            }
          }
        });
      }

      const providerWide = await createPublishedOffering(
        "Provider-wide dining",
        "PROVIDER_WIDE"
      );
      const eventSpecific = await createPublishedOffering(
        "Event-specific dining",
        "EVENT_SPECIFIC"
      );
      const eventAssociated = await createPublishedOffering(
        "Event-associated dining",
        "EVENT_ASSOCIATED"
      );

      const app = request(createApp());
      const generalList = await app.get(
        "/api/v1/vybe/catalogue?category=DINING"
      );
      expect(generalList.status).toBe(200);
      const generalIds = generalList.body.data.offerings.map(
        (offering: { id: string }) => offering.id
      );
      expect(generalIds).toContain(providerWide.id);
      expect(generalIds).toContain(eventAssociated.id);
      expect(generalIds).not.toContain(eventSpecific.id);

      const eventList = await app.get(
        `/api/v1/vybe/catalogue?category=DINING&eventId=${event.id}`
      );
      expect(eventList.status).toBe(200);
      const eventIds = eventList.body.data.offerings.map(
        (offering: { id: string }) => offering.id
      );
      expect(eventIds).toContain(eventSpecific.id);
      expect(eventIds).toContain(eventAssociated.id);
      expect(eventIds).not.toContain(providerWide.id);

      const unscopedDetail = await app.get(
        `/api/v1/vybe/catalogue/${eventSpecific.id}`
      );
      expect(unscopedDetail.status).toBe(404);

      const scopedDetail = await app.get(
        `/api/v1/vybe/catalogue/${eventSpecific.id}?eventId=${event.id}`
      );
      expect(scopedDetail.status).toBe(200);
      expect(scopedDetail.body.data.offering.id).toBe(eventSpecific.id);

      const mismatchedDetail = await app.get(
        `/api/v1/vybe/catalogue/${eventSpecific.id}?eventId=${crypto.randomUUID()}`
      );
      expect(mismatchedDetail.status).toBe(404);
    });
  }
);
