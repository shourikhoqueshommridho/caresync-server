import type { UserRole } from "../types/auth";

export type AdminLockoutDecision =
  | { allowed: true }
  | { allowed: false; code: "SELF_ADMIN_LOCKOUT" | "LAST_ADMIN_LOCKOUT"; statusCode: 403 | 409; message: string };

/**
 * Pure decision helper ensuring an admin account cannot be deactivated or demoted
 * if doing so removes the actor's own admin access or the final active admin.
 */
export function evaluateAdminLockout(params: {
  targetRole: UserRole;
  targetId: string;
  actorId: string;
  activeAdminCount: number;
  nextRole?: UserRole;
  nextActive?: boolean;
}): AdminLockoutDecision {
  const isAdmin = params.targetRole === "ADMIN";
  const remainsAdmin = params.nextRole === undefined || params.nextRole === "ADMIN";
  const remainsActive = params.nextActive === undefined || params.nextActive;

  if (!isAdmin || (remainsAdmin && remainsActive)) {
    return { allowed: true };
  }

  if (params.targetId === params.actorId) {
    return {
      allowed: false,
      code: "SELF_ADMIN_LOCKOUT",
      statusCode: 403,
      message: "You cannot remove your own administrator access.",
    };
  }

  if (params.activeAdminCount <= 1) {
    return {
      allowed: false,
      code: "LAST_ADMIN_LOCKOUT",
      statusCode: 409,
      message: "This is the last active administrator; the action was refused.",
    };
  }

  return { allowed: true };
}
