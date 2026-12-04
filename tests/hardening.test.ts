import { beforeEach, describe, expect, it } from "vitest";
import { GET as listStaff, POST as createStaff } from "@/app/api/admin/staff/route";
import { PATCH as patchStaff } from "@/app/api/admin/staff/[id]/route";
import { POST as resetPassword } from "@/app/api/admin/staff/[id]/password/route";
import { POST as createItem } from "@/app/api/admin/items/route";
import { POST as login } from "@/app/api/auth/login/route";
import { GET as me } from "@/app/api/auth/me/route";
import { GET as health } from "@/app/api/health/route";
import { POST as guestSession } from "@/app/api/guest/session/route";
import { db } from "@/server/db";
import { makeHotel, makeMenu, makeStaff, params, request, resetDb, staffCookie } from "./support/fixtures";

beforeEach(resetDb);

const membershipOf = async (userId: string, hotelId: string) => (await db.hotelMembership.findFirstOrThrow({ where: { userId, hotelId } })).id;
const patch = (cookie: string, id: string, body: unknown) => patchStaff(request(`/api/admin/staff/${id}`, { method: "PATCH", cookie, body }), params({ id }));

describe("staff management", () => {
  it("a manager adds a waiter who can then sign in; the change is audited", async () => {
    const hotel = await makeHotel();
    const manager = await makeStaff(hotel.id, "manager");
    const res = await createStaff(
      request("/api/admin/staff", { cookie: staffCookie(manager), body: { name: "New Waiter", email: "New.Waiter@Test.Hotel", role: "waiter", password: "a-long-password" } }),
      {},
    );
    expect(res.status).toBe(201);
    expect((await res.json()).existingAccount).toBe(false);
    const ok = await login(request("/api/auth/login", { body: { email: "new.waiter@test.hotel", password: "a-long-password" } }), {});
    expect(ok.status).toBe(200);
    expect(await db.auditLog.count({ where: { action: "staff.create", actorUserId: manager.userId } })).toBe(1);

    const list = await (await listStaff(request("/api/admin/staff", { cookie: staffCookie(manager) }), {})).json();
    expect(list.staff.map((s: { email: string }) => s.email)).toContain("new.waiter@test.hotel");
    expect(JSON.stringify(list)).not.toMatch(/passwordHash|scrypt/);
  });

  it("an email already used at another hotel gets a membership, keeping its password", async () => {
    const a = await makeHotel("A");
    const b = await makeHotel("B");
    await makeStaff(a.id, "waiter", "shared@test.hotel");
    const managerB = await makeStaff(b.id, "manager");
    const res = await createStaff(request("/x", { cookie: staffCookie(managerB), body: { name: "Shared", email: "shared@test.hotel", role: "kitchen", password: "ignored-password" } }), {});
    expect((await res.json()).existingAccount).toBe(true);
    expect((await login(request("/x", { body: { email: "shared@test.hotel", password: "password123" } }), {})).status).toBe(200);
    // Manager B cannot reset a password that also unlocks hotel A.
    const id = (await db.hotelMembership.findFirstOrThrow({ where: { hotelId: b.id, user: { email: "shared@test.hotel" } } })).id;
    expect((await resetPassword(request("/x", { cookie: staffCookie(managerB), body: { password: "takeover-password" } }), params({ id }))).status).toBe(403);
  });

  it("refuses duplicates, weak passwords and non-managers", async () => {
    const hotel = await makeHotel();
    const manager = await makeStaff(hotel.id, "manager", "m@test.hotel");
    const waiter = await makeStaff(hotel.id, "waiter");
    const mc = staffCookie(manager);
    expect((await createStaff(request("/x", { cookie: mc, body: { name: "M", email: "m@test.hotel", role: "waiter", password: "a-long-password" } }), {})).status).toBe(409);
    expect((await createStaff(request("/x", { cookie: mc, body: { name: "W", email: "w@test.hotel", role: "waiter", password: "short" } }), {})).status).toBe(400);
    expect((await createStaff(request("/x", { cookie: staffCookie(waiter), body: { name: "W", email: "w@test.hotel", role: "waiter", password: "a-long-password" } }), {})).status).toBe(403);
    expect((await listStaff(request("/x", { cookie: staffCookie(waiter) }), {})).status).toBe(403);
  });

  it("managers cannot create, promote to, or change admins", async () => {
    const hotel = await makeHotel();
    const admin = await makeStaff(hotel.id, "admin");
    const manager = await makeStaff(hotel.id, "manager");
    const waiter = await makeStaff(hotel.id, "waiter");
    const mc = staffCookie(manager);
    expect((await createStaff(request("/x", { cookie: mc, body: { name: "X", email: "x@test.hotel", role: "admin", password: "a-long-password" } }), {})).status).toBe(403);
    expect((await patch(mc, await membershipOf(waiter.userId, hotel.id), { role: "admin" })).status).toBe(403);
    expect((await patch(mc, await membershipOf(admin.userId, hotel.id), { isActive: false })).status).toBe(403);
    expect((await resetPassword(request("/x", { cookie: mc, body: { password: "takeover-password" } }), params({ id: await membershipOf(admin.userId, hotel.id) }))).status).toBe(403);
  });

  it("nobody can deactivate or demote themselves, and the last admin stays", async () => {
    const hotel = await makeHotel();
    const admin = await makeStaff(hotel.id, "admin");
    const ac = staffCookie(admin);
    const self = await membershipOf(admin.userId, hotel.id);
    expect((await (await patch(ac, self, { isActive: false })).json()).error.code).toBe("SELF_CHANGE");
    expect((await (await patch(ac, self, { role: "manager" })).json()).error.code).toBe("SELF_CHANGE");
    expect((await patch(ac, self, { name: "Renamed Admin" })).status).toBe(200);

    const admin2 = await makeStaff(hotel.id, "admin");
    const other = await membershipOf(admin2.userId, hotel.id);
    // admin2 demotes admin 1: fine (admin2 remains)…
    expect((await patch(staffCookie(admin2), self, { role: "manager" })).status).toBe(200);
    // …and admin 1 (now a manager) can no longer touch admin2.
    expect((await patch(ac, other, { isActive: false })).status).toBe(403);
  });

  it("two admins demoting each other at once still leaves one admin", async () => {
    const hotel = await makeHotel();
    const a1 = await makeStaff(hotel.id, "admin");
    const a2 = await makeStaff(hotel.id, "admin");
    const [r1, r2] = await Promise.all([
      patch(staffCookie(a1), await membershipOf(a2.userId, hotel.id), { role: "manager" }),
      patch(staffCookie(a2), await membershipOf(a1.userId, hotel.id), { role: "manager" }),
    ]);
    // One wins. The other gets 409 LAST_ADMIN (raced the check) or 403 (already demoted when it signed in).
    const statuses = [r1.status, r2.status].sort();
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    expect(await db.hotelMembership.count({ where: { hotelId: hotel.id, role: "admin", isActive: true } })).toBe(1);
  });

  it("deactivating someone signs them out on their next request", async () => {
    const hotel = await makeHotel();
    const manager = await makeStaff(hotel.id, "manager");
    const waiter = await makeStaff(hotel.id, "waiter");
    const wc = staffCookie(waiter);
    expect((await me(request("/x", { cookie: wc }), {})).status).toBe(200);
    expect((await patch(staffCookie(manager), await membershipOf(waiter.userId, hotel.id), { isActive: false })).status).toBe(200);
    expect((await me(request("/x", { cookie: wc }), {})).status).toBe(401);
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "staff.update" } });
    expect(log.actorUserId).toBe(manager.userId);
  });

  it("a password reset replaces the old password", async () => {
    const hotel = await makeHotel();
    const manager = await makeStaff(hotel.id, "manager");
    const waiter = await makeStaff(hotel.id, "waiter", "reset@test.hotel");
    const res = await resetPassword(request("/x", { cookie: staffCookie(manager), body: { password: "brand-new-password" } }), params({ id: await membershipOf(waiter.userId, hotel.id) }));
    expect(res.status).toBe(200);
    expect((await login(request("/x", { body: { email: "reset@test.hotel", password: "password123" } }), {})).status).toBe(401);
    expect((await login(request("/x", { body: { email: "reset@test.hotel", password: "brand-new-password" } }), {})).status).toBe(200);
  });
});

describe("request hardening", () => {
  it("refuses state-changing requests from another origin, allows same-origin and no-origin", async () => {
    const hotel = await makeHotel();
    const manager = await makeStaff(hotel.id, "manager");
    const body = { name: "W", email: "w@test.hotel", role: "waiter", password: "a-long-password" };
    const cross = await createStaff(request("/api/admin/staff", { cookie: staffCookie(manager), body, origin: "https://evil.example" }), {});
    expect(cross.status).toBe(403);
    expect(await db.user.count({ where: { email: "w@test.hotel" } })).toBe(0);
    const same = await createStaff(request("/api/admin/staff", { cookie: staffCookie(manager), body, origin: "http://localhost:3000" }), {});
    expect(same.status).toBe(201);
    // GETs are never blocked by the origin check.
    expect((await listStaff(request("/api/admin/staff", { cookie: staffCookie(manager), origin: "https://evil.example" }), {})).status).toBe(200);
  });

  it("rate-limits repeated QR scans from one IP", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 32; i++) {
      statuses.push((await guestSession(request("/api/guest/session", { body: { token: "x".repeat(43) }, ip: "203.0.113.9" }), {})).status);
    }
    expect(statuses.slice(0, 30).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(30)).toEqual([429, 429]);
  });

  it("menu image URLs must be http(s)", async () => {
    const hotel = await makeHotel();
    const { category } = await makeMenu(hotel.id);
    const mc = staffCookie(await makeStaff(hotel.id, "manager"));
    const bad = await createItem(request("/x", { cookie: mc, body: { categoryId: category.id, name: "X", basePrice: "1.00", imageUrl: "javascript:alert(1)" } }), {});
    expect(bad.status).toBe(400);
    const ok = await createItem(request("/x", { cookie: mc, body: { categoryId: category.id, name: "Y", basePrice: "1.00", imageUrl: "https://img.example/y.jpg" } }), {});
    expect(ok.status).toBe(201);
  });

  it("health check reports the database is reachable", async () => {
    const res = await health();
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("ok");
  });
});
