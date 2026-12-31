import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/modules/identity/password.service.js";

const prisma = new PrismaClient();

async function bootstrapSuperAdmin() {
  const email = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("ADMIN_BOOTSTRAP_EMAIL must contain a valid email address");
  }

  const passwordHash =
    password && password.length >= 14 ? await hashPassword(password) : null;

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('events:super-admin-bootstrap'))`;

    const existingUser = await tx.user.findUnique({
      where: { email },
      include: { passwordCredential: true, platformRoles: true }
    });

    if (existingUser?.platformRoles.some((assignment) => assignment.role === "SUPER_ADMIN")) {
      console.info("The requested account already has SUPER_ADMIN. No changes made.");
      return;
    }

    const existingSuperAdmin = await tx.platformRoleAssignment.findFirst({
      where: { role: "SUPER_ADMIN" },
      select: { userId: true }
    });
    if (existingSuperAdmin) {
      throw new Error(
        "A SUPER_ADMIN already exists. Refusing to create or grant another bootstrap administrator."
      );
    }

    if (existingUser?.status !== undefined && existingUser.status !== "ACTIVE") {
      throw new Error("The target account is not active. Resolve its account status first.");
    }

    if ((!existingUser || !existingUser.passwordCredential) && !passwordHash) {
      throw new Error(
        "Set ADMIN_BOOTSTRAP_PASSWORD to a password of at least 14 characters when creating an account or password credential."
      );
    }

    const now = new Date();
    const user = existingUser
      ? await tx.user.update({
          where: { id: existingUser.id },
          data: {
            ...(existingUser.emailVerifiedAt ? {} : { emailVerifiedAt: now }),
            ...(!existingUser.passwordCredential && passwordHash
              ? { passwordCredential: { create: { passwordHash } } }
              : {})
          },
          select: { id: true }
        })
      : await tx.user.create({
          data: {
            email,
            emailVerifiedAt: now,
            passwordCredential: {
              create: { passwordHash: passwordHash! }
            }
          },
          select: { id: true }
        });

    await tx.platformRoleAssignment.create({
      data: { userId: user.id, role: "SUPER_ADMIN" }
    });
    await tx.auditLog.create({
      data: {
        actorType: "system",
        action: "platform.super_admin.bootstrapped",
        resourceType: "user",
        resourceId: user.id,
        metadata: { targetEmail: email, method: "one_time_cli_bootstrap" }
      }
    });
  });

  console.info("SUPER_ADMIN bootstrap completed or was already satisfied.");
}

try {
  await bootstrapSuperAdmin();
} catch (error) {
  console.error(
    "SUPER_ADMIN bootstrap failed:",
    error instanceof Error ? error.message : "Unknown error"
  );
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
