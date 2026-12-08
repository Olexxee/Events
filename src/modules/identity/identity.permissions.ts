import type { PlatformRole } from "@prisma/client";

const ROLE_PERMISSIONS: Record<PlatformRole, readonly string[]> = {
  SUPPORT: ["platform:support:read"],
  PLATFORM_ADMIN: [
    "platform:admin:read",
    "platform:moderation:manage",
    "platform:organizers:review",
    "platform:vybe:providers:review",
    "platform:vybe:catalogue:manage",
    "platform:events:access:intervene",
    "platform:commerce:reservation-recover"
  ],
  FINANCE_ADMIN: ["finance:read", "finance:reconcile"],
  SUPER_ADMIN: [
    "platform:support:read",
    "platform:admin:read",
    "platform:moderation:manage",
    "platform:organizers:review",
    "platform:vybe:providers:review",
    "platform:vybe:catalogue:manage",
    "finance:read",
    "finance:reconcile",
    "platform:configuration:manage",
    "platform:roles:manage",
    "platform:events:access:intervene",
    "platform:commerce:reservation-recover"
  ]
};

export function resolvePlatformPermissions(roles: PlatformRole[]): string[] {
  return [...new Set(roles.flatMap((role) => ROLE_PERMISSIONS[role]))];
}

export function hasPermission(
  granted: readonly string[],
  required: string
): boolean {
  return granted.includes(required);
}
