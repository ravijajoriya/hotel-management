import { beforeEach, describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { GET as me } from "@/app/api/auth/me/route";
import { GET as listTablesRoute, POST as createTableRoute } from "@/app/api/admin/tables/route";
import { POST as issueQr, DELETE as revokeQr } from "@/app/api/admin/tables/[id]/qr/route";
import { GET as guestSessionGet, POST as guestSessionPost } from "@/app/api/guest/session/route";
import { db } from "@/server/db";
import { guestCookie, makeHotel, makeStaff, makeTable, params, request, resetDb, staffCookie } from "./support/fixtures";

beforeEach(resetDb);

describe("staff sign-in and hotel scoping", () => {
  it("signs in with valid credentials and rejects a wrong password", async () => {
    const hotel = await makeHotel();
    await makeStaff(hotel.id, "waiter", "wendy@test.hotel");

    const bad = await login(request("/api/auth/login", { body: { email: "wendy@test.hotel", password: "nope" } }), {});
    expect(bad.status).toBe(401);

    const ok = await login(request("/api/auth/login", { body: { email: "WENDY@test.hotel", password: "password123" } }), {});
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toContain("hq_staff=");
    expect((await ok.json()).role).toBe("waiter");
  });

  it("deactivated membership loses access immediately", async () => {
    const hotel = await makeHotel();
    const waiter = await makeStaff(hotel.id, "waiter");
    const cookie = staffCookie(waiter);
    expect((await me(request("/api/auth/me", { cookie }), {})).status).toBe(200);
    await db.hotelMembership.updateMany({ where: { userId: waiter.userId }, data: { isActive: false } });
    expect((await me(request("/api/auth/me", { cookie }), {})).status).toBe(401);
  });

  it("a staff cookie for hotel A cannot be replayed against hotel B", async () => {
    const a = await makeHotel("A");
    const b = await makeHotel("B");
    const managerA = await makeStaff(a.id, "manager");
    // Forge a cookie claiming hotel B for a user who only belongs to A.
    const forged = staffCookie({ userId: managerA.userId, hotelId: b.id });
    expect((await listTablesRoute(request("/api/admin/tables", { cookie: forged }), {})).status).toBe(401);
  });

  it("manager sees only their own hotel's tables; waiter and kitchen cannot manage tables", async () => {
    const a = await makeHotel("A");
    const b = await makeHotel("B");
    await makeTable(a.id, "A1");
    await makeTable(b.id, "B1");
    const managerA = await makeStaff(a.id, "manager");
    const res = await listTablesRoute(request("/api/admin/tables", { cookie: staffCookie(managerA) }), {});
    const body = await res.json();
    expect(body.tables.map((t: { label: string }) => t.label)).toEqual(["A1"]);

    for (const role of ["waiter", "kitchen"] as const) {
      const s = await makeStaff(a.id, role);
      const r = await createTableRoute(request("/api/admin/tables", { cookie: staffCookie(s), body: { label: "X" } }), {});
      expect(r.status).toBe(403);
    }
  });

  it("manager cannot issue a QR for another hotel's table", async () => {
    const a = await makeHotel("A");
    const b = await makeHotel("B");
    const { table: tableB } = await makeTable(b.id, "B1");
    const managerA = await makeStaff(a.id, "manager");
    const res = await issueQr(request(`/api/admin/tables/${tableB.id}/qr`, { method: "POST", cookie: staffCookie(managerA) }), params({ id: tableB.id }));
    expect(res.status).toBe(404);
  });
});

describe("QR tokens and guest sessions", () => {
  it("only the token hash is stored", async () => {
    const hotel = await makeHotel();
    const { rawToken, qr } = await makeTable(hotel.id);
    expect(qr.tokenHash).not.toContain(rawToken);
    expect(qr.tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("valid QR opens a session; guests at the same table share it", async () => {
    const hotel = await makeHotel();
    const { rawToken } = await makeTable(hotel.id);
    const r1 = await guestSessionPost(request("/api/guest/session", { body: { token: rawToken } }), {});
    const r2 = await guestSessionPost(request("/api/guest/session", { body: { token: rawToken }, ip: "10.0.0.2" }), {});
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(await db.tableSession.count()).toBe(1);

    const cookie = r1.headers.get("set-cookie")!.split(";")[0];
    const info = await guestSessionGet(request("/api/guest/session", { cookie }), {});
    expect((await info.json()).table.label).toBe("T1");
  });

  it("unknown token is rejected", async () => {
    const res = await guestSessionPost(request("/api/guest/session", { body: { token: "x".repeat(43) } }), {});
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("QR_INVALID");
  });

  it("revoked QR no longer opens the menu, and existing guest cookies stop working", async () => {
    const hotel = await makeHotel();
    const { table, rawToken, qr } = await makeTable(hotel.id);
    const manager = await makeStaff(hotel.id, "manager");

    const opened = await guestSessionPost(request("/api/guest/session", { body: { token: rawToken } }), {});
    const session = await db.tableSession.findFirstOrThrow();
    const cookie = guestCookie(session.id, qr.id);
    expect(opened.status).toBe(200);

    const revoke = await revokeQr(request(`/api/admin/tables/${table.id}/qr`, { method: "DELETE", cookie: staffCookie(manager) }), params({ id: table.id }));
    expect(revoke.status).toBe(200);

    const reopen = await guestSessionPost(request("/api/guest/session", { body: { token: rawToken } }), {});
    expect(reopen.status).toBe(401);
    const read = await guestSessionGet(request("/api/guest/session", { cookie }), {});
    expect(read.status).toBe(401);
    expect(await db.auditLog.count({ where: { action: "qr.revoke" } })).toBe(1);
  });

  it("issuing a new QR revokes the previous one and the new link works", async () => {
    const hotel = await makeHotel();
    const { table, rawToken } = await makeTable(hotel.id);
    const manager = await makeStaff(hotel.id, "manager");
    const res = await issueQr(request(`/api/admin/tables/${table.id}/qr`, { method: "POST", cookie: staffCookie(manager) }), params({ id: table.id }));
    const body = await res.json();
    expect(body.svg).toContain("<svg");
    const newToken = body.url.split("/t/")[1];

    expect((await guestSessionPost(request("/api/guest/session", { body: { token: rawToken } }), {})).status).toBe(401);
    expect((await guestSessionPost(request("/api/guest/session", { body: { token: newToken } }), {})).status).toBe(200);
  });
});
