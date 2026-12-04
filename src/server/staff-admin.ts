import { z } from "zod";
import type { StaffRole } from "@/generated/prisma/client";
import { db, type Tx } from "./db";
import { audit } from "./audit";
import { hashPassword } from "./crypto";
import { conflict, forbidden, notFound } from "./errors";
import type { StaffContext } from "./auth/staff";

const password = z.string().min(10, "Passwords need at least 10 characters").max(200);
const role = z.enum(["admin", "manager", "waiter", "kitchen"]);

export const createStaffInput = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(200),
  role,
  password,
});

export const updateStaffInput = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  role: role.optional(),
  isActive: z.boolean().optional(),
});

export const resetPasswordInput = z.object({ password });

/** Only admins may grant, change or remove the admin role. */
function assertCanManageRole(actor: StaffContext, target: StaffRole) {
  if (target === "admin" && actor.role !== "admin") throw forbidden("Only an admin can manage admin accounts");
}

/**
 * Never leave a hotel without an active admin. The hotel row is locked first so two admins
 * demoting each other at the same moment can't both pass the check.
 */
async function assertAdminRemains(tx: Tx, hotelId: string, excludingMembershipId: string) {
  await tx.$queryRaw`SELECT id FROM hotels WHERE id = ${hotelId}::uuid FOR UPDATE`;
  const others = await tx.hotelMembership.count({
    where: { hotelId, role: "admin", isActive: true, id: { not: excludingMembershipId }, user: { isActive: true } },
  });
  if (others === 0) throw conflict("LAST_ADMIN", "This is the hotel's only active admin. Make someone else an admin first.");
}

export async function listStaff(staff: StaffContext) {
  const members = await db.hotelMembership.findMany({
    where: { hotelId: staff.hotelId },
    include: { user: { select: { id: true, name: true, email: true, isActive: true } } },
    orderBy: [{ isActive: "desc" }, { role: "asc" }, { user: { name: "asc" } }],
  });
  return members.map((m) => ({
    id: m.id,
    userId: m.userId,
    name: m.user.name,
    email: m.user.email,
    role: m.role,
    isActive: m.isActive && m.user.isActive,
    isMe: m.userId === staff.userId,
    createdAt: m.createdAt.toISOString(),
  }));
}

/**
 * Add a staff member to this hotel. An email that already has an account (e.g. at a sister
 * property) gets a membership here; their existing password is left untouched.
 */
export async function createStaff(staff: StaffContext, input: z.infer<typeof createStaffInput>) {
  assertCanManageRole(staff, input.role);
  return db.$transaction(async (tx) => {
    let user = await tx.user.findUnique({ where: { email: input.email } });
    const existingAccount = user !== null;
    if (user) {
      const existing = await tx.hotelMembership.findUnique({ where: { hotelId_userId: { hotelId: staff.hotelId, userId: user.id } } });
      if (existing) throw conflict("ALREADY_STAFF", "This person already has an account at this hotel");
    } else {
      user = await tx.user.create({ data: { name: input.name, email: input.email, passwordHash: await hashPassword(input.password) } });
    }
    const membership = await tx.hotelMembership.create({ data: { hotelId: staff.hotelId, userId: user.id, role: input.role } });
    await audit(
      { hotelId: staff.hotelId, actorUserId: staff.userId, action: "staff.create", entityType: "membership", entityId: membership.id, details: { email: input.email, role: input.role } },
      tx,
    );
    return { id: membership.id, existingAccount };
  });
}

export async function updateStaff(staff: StaffContext, membershipId: string, input: z.infer<typeof updateStaffInput>) {
  return db.$transaction(async (tx) => {
    const m = await tx.hotelMembership.findFirst({ where: { id: membershipId, hotelId: staff.hotelId }, include: { user: true } });
    if (!m) throw notFound("Staff member");
    assertCanManageRole(staff, m.role);
    if (input.role) assertCanManageRole(staff, input.role);
    if (m.userId === staff.userId && (input.isActive === false || (input.role && input.role !== m.role))) {
      throw conflict("SELF_CHANGE", "You can't deactivate yourself or change your own role. Ask another manager or admin.");
    }
    const losesAdmin = m.role === "admin" && m.isActive && (input.isActive === false || (input.role && input.role !== "admin"));
    if (losesAdmin) await assertAdminRemains(tx, staff.hotelId, m.id);

    await tx.hotelMembership.update({
      where: { id: m.id },
      data: { ...(input.role && { role: input.role }), ...(input.isActive !== undefined && { isActive: input.isActive }) },
    });
    if (input.name && input.name !== m.user.name) await tx.user.update({ where: { id: m.userId }, data: { name: input.name } });
    await audit(
      {
        hotelId: staff.hotelId,
        actorUserId: staff.userId,
        action: "staff.update",
        entityType: "membership",
        entityId: m.id,
        details: { email: m.user.email, before: { role: m.role, isActive: m.isActive }, change: input },
      },
      tx,
    );
    return { id: m.id };
  });
}

/** Set a new password for a staff member (e.g. forgotten password). To lock someone out immediately, deactivate them instead. */
export async function resetStaffPassword(staff: StaffContext, membershipId: string, input: z.infer<typeof resetPasswordInput>) {
  const m = await db.hotelMembership.findFirst({ where: { id: membershipId, hotelId: staff.hotelId }, include: { user: true } });
  if (!m) throw notFound("Staff member");
  assertCanManageRole(staff, m.role);
  // A user can belong to several hotels; only reset if every membership is in a hotel this actor manages.
  const elsewhere = await db.hotelMembership.count({ where: { userId: m.userId, hotelId: { not: staff.hotelId } } });
  if (elsewhere > 0) throw forbidden("This account is shared with another property. Ask that property's admin, or the person, to reset it.");
  await db.user.update({ where: { id: m.userId }, data: { passwordHash: await hashPassword(input.password) } });
  await audit({ hotelId: staff.hotelId, actorUserId: staff.userId, action: "staff.reset_password", entityType: "membership", entityId: m.id, details: { email: m.user.email } });
  return { id: m.id };
}
