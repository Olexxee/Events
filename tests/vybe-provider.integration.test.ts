import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  addProviderApplicationEvidence,
  getProviderEvidenceForApplicantDownload,
  changeProviderApprovalStatus,
  listOrganizationProviderApplications,
  listOrganizationProviderApprovals,
  reviewProviderApplication,
  submitProviderApplication,
  submitProviderApplications
} from "../src/modules/vybe-provider/vybe-provider.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)("Vybe provider PostgreSQL integration", () => {
  beforeAll(async () => {
    await connectDatabase();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  async function createApplicant(emailVerified = true) {
    const user = await prisma.user.create({
      data: {
        email: `vybe-applicant-${crypto.randomUUID()}@events.test`,
        ...(emailVerified ? { emailVerifiedAt: new Date() } : {})
      }
    });

    const organization = await prisma.organization.create({
      data: {
        name: "Vybe Provider Test",
        slug: `vybe-provider-${crypto.randomUUID()}`,
        createdById: user.id,
        memberships: {
          create: {
            userId: user.id,
            role: "OWNER",
            status: "ACTIVE"
          }
        }
      }
    });

    return { user, organization };
  }

  async function createPrivateEvidenceAsset(
    userId: string,
    organizationId: string
  ) {
    return prisma.mediaAsset.create({
      data: {
        organizationId,
        ownerUserId: userId,
        resourceType: "DOCUMENT",
        purpose: "VYBE_PROVIDER_EVIDENCE",
        accessScope: "PRIVATE_EVIDENCE",
        scanStatus: "CLEAN",
        status: "ACTIVE",
        publicId: `events/organizations/${organizationId}/vybe/private-evidence/${crypto.randomUUID()}`,
        cloudinaryAssetId: `test-${crypto.randomUUID()}`,
        format: "pdf",
        bytes: 512,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        uploadedAt: new Date()
      }
    });
  }

  async function submit(
    userId: string,
    organizationId: string,
    withEvidence = false
  ) {
    const evidenceAsset = withEvidence
      ? await createPrivateEvidenceAsset(userId, organizationId)
      : null;
    return submitProviderApplication({
      organizationId,
      applicantUserId: userId,
      category: "ACCOMMODATION",
      serviceDescription: "We operate serviced apartments for short stays.",
      supplyAuthorityStatement:
        "Our organization owns and directly operates these apartments.",
      supplyAuthorityAttested: true,
      termsAccepted: true,
      locations: [{ city: "Ile-Ife", state: "Osun", country: "Nigeria" }],
      ...(withEvidence
        ? {
            evidence: [
              {
                evidenceType: "operating-permit",
                requirementReason:
                  "Requested for this accommodation service based on its operating risk.",
                mediaAssetId: evidenceAsset!.id
              }
            ]
          }
        : {})
    });
  }

  it("requires an active account with a verified contact channel", async () => {
    const { user, organization } = await createApplicant(false);

    await expect(submit(user.id, organization.id)).rejects.toMatchObject({
      code: "VERIFIED_ACTIVE_ACCOUNT_REQUIRED"
    });
  });

  it("creates a provider application linked to the existing organization", async () => {
    const { user, organization } = await createApplicant();
    const application = await submit(user.id, organization.id, true);

    expect(application.organizationId).toBe(organization.id);
    expect(application.applicantUserId).toBe(user.id);
    expect(application.status).toBe("SUBMITTED");
    expect(application.locations).toHaveLength(1);
    expect(application.evidence).toHaveLength(1);
    expect(
      await prisma.outboxMessage.findFirst({
        where: {
          aggregateId: application.id,
          eventType: "vybe.provider_application.submitted.v1"
        }
      })
    ).not.toBeNull();
    expect(
      await prisma.vybeProviderProfile.count({
        where: { organizationId: organization.id }
      })
    ).toBe(0);
  });

  it("prevents applicants from reviewing their own applications", async () => {
    const { user, organization } = await createApplicant();
    const application = await submit(user.id, organization.id);

    await expect(
      reviewProviderApplication({
        applicationId: application.id,
        reviewerUserId: user.id,
        decision: "APPROVED",
        reason: "Attempted self approval is not permitted."
      })
    ).rejects.toMatchObject({
      code: "VYBE_PROVIDER_SELF_REVIEW_FORBIDDEN"
    });
  });

  it("prevents organization-affiliated platform reviewers from reviewing", async () => {
    const { user, organization } = await createApplicant();
    const reviewer = await prisma.user.create({
      data: {
        email: `vybe-conflicted-reviewer-${crypto.randomUUID()}@events.test`
      }
    });
    await prisma.organizationMembership.create({
      data: {
        organizationId: organization.id,
        userId: reviewer.id,
        role: "ADMIN",
        status: "ACTIVE"
      }
    });
    const application = await submit(user.id, organization.id);

    await expect(
      reviewProviderApplication({
        applicationId: application.id,
        reviewerUserId: reviewer.id,
        decision: "APPROVED",
        reason: "An affiliated reviewer must not approve this application."
      })
    ).rejects.toMatchObject({
      code: "ORGANIZATION_CONFLICTED_REVIEWER"
    });
  });

  it("approves only after submitted evidence has been accepted and creates a scoped approval", async () => {
    const { user, organization } = await createApplicant();
    const reviewer = await prisma.user.create({
      data: {
        email: `vybe-reviewer-${crypto.randomUUID()}@events.test`
      }
    });
    const application = await submit(user.id, organization.id, true);
    const evidence = application.evidence[0];

    if (!evidence) {
      throw new Error("Expected the application to include evidence");
    }

    const approved = await reviewProviderApplication({
      applicationId: application.id,
      reviewerUserId: reviewer.id,
      decision: "APPROVED",
      reason: "The required evidence and supply authority have been verified.",
      conditions: ["Approval is limited to the submitted location."],
      evidenceDecisions: [
        {
          evidenceId: evidence.id,
          status: "ACCEPTED",
          reason:
            "The evidence is current and satisfies the recorded requirement."
        }
      ]
    });

    expect(approved.status).toBe("APPROVED");
    expect(
      await prisma.outboxMessage.findFirst({
        where: {
          aggregateId: application.id,
          eventType: "vybe.provider_application.reviewed.v1"
        }
      })
    ).not.toBeNull();
    const profile = await prisma.vybeProviderProfile.findUniqueOrThrow({
      where: { organizationId: organization.id },
      include: { approvals: true }
    });

    expect(profile.approvals).toHaveLength(1);
    expect(
      await prisma.outboxMessage.findFirst({
        where: {
          aggregateId: profile.approvals[0]?.id,
          eventType: "vybe.provider_approval.granted.v1"
        }
      })
    ).not.toBeNull();
    expect(profile.approvals[0]).toMatchObject({
      category: "ACCOMMODATION",
      status: "ACTIVE",
      approvedByUserId: reviewer.id,
      conditions: ["Approval is limited to the submitted location."]
    });
  });

  it("allows requested evidence to be resubmitted without deleting its review history", async () => {
    const { user, organization } = await createApplicant();
    const reviewer = await prisma.user.create({
      data: {
        email: `vybe-reviewer-${crypto.randomUUID()}@events.test`
      }
    });
    const application = await submit(user.id, organization.id, true);
    const oldEvidence = application.evidence[0];

    if (!oldEvidence) {
      throw new Error("Expected the application to include evidence");
    }

    await reviewProviderApplication({
      applicationId: application.id,
      reviewerUserId: reviewer.id,
      decision: "NEEDS_INFORMATION",
      reason: "Please provide a current version of the operating permit."
    });

    const replacement = await addProviderApplicationEvidence({
      applicationId: application.id,
      applicantUserId: user.id,
      evidence: [
        {
          evidenceType: "operating-permit",
          requirementReason:
            "Replacement evidence requested by the review team.",
          mediaAssetId: (
            await createPrivateEvidenceAsset(user.id, organization.id)
          ).id
        }
      ]
    });

    expect(replacement).toHaveLength(1);
    expect(replacement[0]?.status).toBe("PENDING");
    expect(
      await prisma.vybeProviderEvidence.findUniqueOrThrow({
        where: { id: oldEvidence.id },
        select: { status: true }
      })
    ).toEqual({ status: "SUPERSEDED" });
    expect(
      await prisma.vybeProviderApplication.findUniqueOrThrow({
        where: { id: application.id },
        select: { status: true }
      })
    ).toEqual({ status: "SUBMITTED" });
  });

  it("retains suspension and revocation history and blocks reapplication", async () => {
    const { user, organization } = await createApplicant();
    const reviewer = await prisma.user.create({
      data: {
        email: `vybe-reviewer-${crypto.randomUUID()}@events.test`
      }
    });
    const application = await submit(user.id, organization.id);

    await reviewProviderApplication({
      applicationId: application.id,
      reviewerUserId: reviewer.id,
      decision: "APPROVED",
      reason: "The provider meets the baseline approval requirements."
    });

    const approval = await prisma.vybeProviderApproval.findFirstOrThrow({
      where: { applicationId: application.id }
    });

    const suspended = await changeProviderApprovalStatus({
      approvalId: approval.id,
      reviewerUserId: reviewer.id,
      action: "SUSPENDED",
      reason: "A material safety concern requires immediate restriction."
    });

    expect(suspended.status).toBe("SUSPENDED");
    await expect(submit(user.id, organization.id)).rejects.toMatchObject({
      code: "VYBE_PROVIDER_CATEGORY_RESTRICTED"
    });

    const revoked = await changeProviderApprovalStatus({
      approvalId: approval.id,
      reviewerUserId: reviewer.id,
      action: "REVOKED",
      reason: "The provider failed to resolve the documented safety concern."
    });

    expect(revoked.status).toBe("REVOKED");
    expect(
      await prisma.vybeProviderReview.findMany({
        where: { applicationId: application.id },
        select: { action: true },
        orderBy: { createdAt: "asc" }
      })
    ).toMatchObject([
      { action: "APPROVED" },
      { action: "SUSPENDED" },
      { action: "REVOKED" }
    ]);
  });

  it("lets active organization admins read application status without private storage references", async () => {
    const { user, organization } = await createApplicant();
    const admin = await prisma.user.create({
      data: { email: `vybe-org-admin-${crypto.randomUUID()}@events.test` }
    });
    await prisma.organizationMembership.create({
      data: {
        organizationId: organization.id,
        userId: admin.id,
        role: "ADMIN",
        status: "ACTIVE"
      }
    });
    const application = await submit(user.id, organization.id, true);

    const applications = await listOrganizationProviderApplications({
      organizationId: organization.id,
      actorUserId: admin.id
    });

    expect(applications).toHaveLength(1);
    expect(applications[0]).toMatchObject({
      id: application.id,
      organizationId: organization.id,
      applicantUserId: user.id,
      status: "SUBMITTED"
    });
    expect(applications[0]?.evidence[0]).not.toHaveProperty("storageReference");
    expect(applications[0]?.locations[0]).toMatchObject({
      city: "Ile-Ife",
      state: "Osun",
      country: "Nigeria"
    });
  });

  it("exposes current approvals and calculates expiry without mutating approval history", async () => {
    const { user, organization } = await createApplicant();
    const admin = await prisma.user.create({
      data: { email: `vybe-org-admin-${crypto.randomUUID()}@events.test` }
    });
    await prisma.organizationMembership.create({
      data: {
        organizationId: organization.id,
        userId: admin.id,
        role: "ADMIN",
        status: "ACTIVE"
      }
    });
    const reviewer = await prisma.user.create({
      data: {
        email: `vybe-independent-reviewer-${crypto.randomUUID()}@events.test`
      }
    });
    const application = await submit(user.id, organization.id);

    await reviewProviderApplication({
      applicationId: application.id,
      reviewerUserId: reviewer.id,
      decision: "APPROVED",
      reason: "The provider meets the approval requirements.",
      conditions: ["Only the approved location may be served."]
    });
    const approval = await prisma.vybeProviderApproval.findFirstOrThrow({
      where: { applicationId: application.id }
    });
    await prisma.vybeProviderApproval.update({
      where: { id: approval.id },
      data: { expiresAt: new Date(Date.now() - 60_000) }
    });

    const approvals = await listOrganizationProviderApprovals({
      organizationId: organization.id,
      actorUserId: admin.id
    });

    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({
      id: approval.id,
      category: "ACCOMMODATION",
      status: "ACTIVE",
      effectiveStatus: "EXPIRED",
      conditions: ["Only the approved location may be served."]
    });
    expect(
      await prisma.vybeProviderApproval.findUniqueOrThrow({
        where: { id: approval.id },
        select: { status: true }
      })
    ).toEqual({ status: "ACTIVE" });
  });

  it("denies organization-scoped provider reads to users without active owner/admin authority", async () => {
    const { organization } = await createApplicant();
    const outsider = await prisma.user.create({
      data: { email: `vybe-outsider-${crypto.randomUUID()}@events.test` }
    });

    await expect(
      listOrganizationProviderApplications({
        organizationId: organization.id,
        actorUserId: outsider.id
      })
    ).rejects.toMatchObject({ code: "ORGANIZATION_AUTHORITY_REQUIRED" });
    await expect(
      listOrganizationProviderApprovals({
        organizationId: organization.id,
        actorUserId: outsider.id
      })
    ).rejects.toMatchObject({ code: "ORGANIZATION_AUTHORITY_REQUIRED" });
  });

  it("rejects evidence assets from another organization", async () => {
    const applicant = await createApplicant();
    const other = await createApplicant();
    const foreignAsset = await createPrivateEvidenceAsset(
      other.user.id,
      other.organization.id
    );

    await expect(
      submitProviderApplication({
        organizationId: applicant.organization.id,
        applicantUserId: applicant.user.id,
        category: "ACCOMMODATION",
        serviceDescription: "We operate serviced apartments for short stays.",
        supplyAuthorityStatement:
          "Our organization owns and directly operates these apartments.",
        supplyAuthorityAttested: true,
        termsAccepted: true,
        locations: [{ city: "Ile-Ife", state: "Osun", country: "Nigeria" }],
        evidence: [
          {
            evidenceType: "operating-permit",
            requirementReason:
              "The operating permit is required for this accommodation service.",
            mediaAssetId: foreignAsset.id
          }
        ]
      })
    ).rejects.toMatchObject({ code: "VYBE_PROVIDER_EVIDENCE_ASSET_INVALID" });
  });

  it("authorizes and audits private evidence downloads without returning a delivery URL", async () => {
    const { user, organization } = await createApplicant();
    const application = await submit(user.id, organization.id, true);
    const evidence = application.evidence[0];
    if (!evidence) throw new Error("Expected evidence");

    const asset = await getProviderEvidenceForApplicantDownload({
      applicationId: application.id,
      evidenceId: evidence.id,
      organizationId: organization.id,
      actorUserId: user.id
    });
    expect(asset).toMatchObject({ resourceType: "DOCUMENT", format: "pdf" });
    expect(asset).not.toHaveProperty("secureUrl");

    const outsider = await prisma.user.create({
      data: {
        email: `vybe-evidence-outsider-${crypto.randomUUID()}@events.test`
      }
    });
    await expect(
      getProviderEvidenceForApplicantDownload({
        applicationId: application.id,
        evidenceId: evidence.id,
        organizationId: organization.id,
        actorUserId: outsider.id
      })
    ).rejects.toMatchObject({ code: "VYBE_PROVIDER_EVIDENCE_ACCESS_DENIED" });

    const audits = await prisma.auditLog.findMany({
      where: {
        resourceId: evidence.id,
        action: "vybe.provider_evidence.download"
      },
      select: { outcome: true },
      orderBy: { occurredAt: "asc" }
    });
    expect(audits.map((entry) => entry.outcome)).toEqual(["success", "denied"]);
  });

  it("blocks approval when legacy evidence has not been re-uploaded", async () => {
    const { user, organization } = await createApplicant();
    const application = await submit(user.id, organization.id);
    await prisma.vybeProviderEvidence.create({
      data: {
        applicationId: application.id,
        evidenceType: "operating-permit",
        requirementReason:
          "A valid operating permit is required for this provider category.",
        legacyStorageReference: "untrusted://legacy-evidence",
        legacyStatusSnapshot: "ACCEPTED",
        status: "REUPLOAD_REQUIRED"
      }
    });
    const reviewer = await prisma.user.create({
      data: { email: `vybe-legacy-reviewer-${crypto.randomUUID()}@events.test` }
    });

    await expect(
      reviewProviderApplication({
        applicationId: application.id,
        reviewerUserId: reviewer.id,
        decision: "APPROVED",
        reason: "The provider meets the baseline approval requirements."
      })
    ).rejects.toMatchObject({ code: "VYBE_PROVIDER_EVIDENCE_REVIEW_REQUIRED" });
  });

  it("submits up to three distinct categories as one atomic application group", async () => {
    const { user, organization } = await createApplicant();
    const submission = await submitProviderApplications({
      organizationId: organization.id,
      applicantUserId: user.id,
      categories: [
        {
          category: "DINING",
          serviceDescription:
            "We operate a restaurant and private dining service.",
          supplyAuthorityStatement:
            "Our organization owns and operates the dining business.",
          locations: [{ city: "Ibadan", state: "Oyo", country: "Nigeria" }]
        },
        {
          category: "DRINKS",
          serviceDescription: "We provide managed beverage and bar service.",
          supplyAuthorityStatement:
            "Our organization is authorized to operate the beverage service.",
          locations: [{ city: "Lagos", state: "Lagos", country: "Nigeria" }]
        },
        {
          category: "TABLES_LOUNGES",
          serviceDescription:
            "We manage reserved tables and lounge experiences.",
          supplyAuthorityStatement:
            "Our organization controls and supplies the lounge inventory.",
          locations: [{ city: "Abuja", state: "FCT", country: "Nigeria" }]
        }
      ],
      supplyAuthorityAttested: true,
      termsAccepted: true
    });

    expect(submission.applications).toHaveLength(3);
    expect(
      new Set(submission.applications.map((item) => item.category)).size
    ).toBe(3);
    expect(
      submission.applications.every(
        (item) => item.applicationGroupId === submission.applicationGroupId
      )
    ).toBe(true);
    expect(
      submission.applications.every((item) => item.locations.length === 1)
    ).toBe(true);
    expect(
      submission.applications.find((item) => item.category === "DRINKS")
        ?.locations[0]
    ).toMatchObject({ city: "Lagos", state: "Lagos", country: "Nigeria" });
    expect(
      submission.applications.find((item) => item.category === "TABLES_LOUNGES")
        ?.locations[0]
    ).toMatchObject({ city: "Abuja", state: "FCT", country: "Nigeria" });
    expect(
      await prisma.vybeProviderApplication.count({
        where: {
          organizationId: organization.id,
          applicationGroupId: submission.applicationGroupId
        }
      })
    ).toBe(3);
  });

  it("rolls back every category when one selected category already has an open application", async () => {
    const { user, organization } = await createApplicant();
    await submit(user.id, organization.id);

    await expect(
      submitProviderApplications({
        organizationId: organization.id,
        applicantUserId: user.id,
        categories: [
          {
            category: "DINING",
            serviceDescription:
              "We operate a restaurant and private dining service.",
            supplyAuthorityStatement:
              "Our organization owns and operates the dining business.",
            locations: [{ city: "Ibadan", state: "Oyo", country: "Nigeria" }]
          },
          {
            category: "ACCOMMODATION",
            serviceDescription:
              "We operate serviced apartments for short stays.",
            supplyAuthorityStatement:
              "Our organization owns and directly operates these apartments.",
            locations: [{ city: "Ibadan", state: "Oyo", country: "Nigeria" }]
          }
        ],
        supplyAuthorityAttested: true,
        termsAccepted: true
      })
    ).rejects.toMatchObject({
      code: "VYBE_PROVIDER_APPLICATION_ALREADY_OPEN"
    });

    expect(
      await prisma.vybeProviderApplication.count({
        where: { organizationId: organization.id, category: "DINING" }
      })
    ).toBe(0);
  });
});
