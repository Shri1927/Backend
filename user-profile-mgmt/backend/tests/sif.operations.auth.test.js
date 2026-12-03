import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  permissions: vi.fn(),
  monitor: vi.fn(),
}));
vi.mock("../src/config/database.js", () => ({
  prisma: { userSession: { findUnique: mocks.session } },
}));
vi.mock("../src/config/redis.js", () => ({ redis: {} }));
vi.mock("../src/modules/rbac/rbac.service.js", async (original) => ({
  ...(await original()),
  resolveEffectivePermissions: mocks.permissions,
}));
vi.mock("../src/modules/superAdmin/sifOperations.service.js", () => ({
  getSifOperations: mocks.monitor,
}));

import { superAdminRouter } from "../src/modules/superAdmin/superAdmin.routes.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { signAccessToken } from "../src/security/jwt.js";

const app = express()
  .use(cookieParser())
  .use("/super-admin", superAdminRouter)
  .use(errorHandler);
const claims = {
  sub: "user-id",
  sid: "session-id",
  appId: "app-id",
  role: "SUPER_ADMIN",
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({
    id: claims.sid,
    userId: claims.sub,
    applicationId: claims.appId,
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60000),
  });
  mocks.permissions.mockResolvedValue({
    roleCode: "SUPER_ADMIN",
    permissions: [{ code: "system.monitor", allowed: true }],
  });
  mocks.monitor.mockResolvedValue({ status: "connected", snapshot: {} });
});

describe("superadmin operations authorization", () => {
  it("requires an active admin session and rejects client tokens", async () => {
    expect((await request(app).get("/super-admin/system/sif")).status).toBe(
      401,
    );
    expect(
      (
        await request(app)
          .get("/super-admin/system/sif")
          .set("Authorization", `Bearer ${signAccessToken(claims)}`)
      ).status,
    ).toBe(401);
    mocks.session.mockResolvedValue(null);
    expect(
      (
        await request(app)
          .get("/super-admin/system/sif")
          .set(
            "Authorization",
            `Bearer ${signAccessToken(claims, "sifguru-admin")}`,
          )
      ).status,
    ).toBe(401);
    expect(mocks.monitor).not.toHaveBeenCalled();
  });
  it("rejects a business admin and a superadmin with an explicit monitoring deny", async () => {
    const token = signAccessToken(claims, "sifguru-admin");
    mocks.permissions.mockResolvedValue({
      roleCode: "VB_ADMIN",
      permissions: [{ code: "system.monitor", allowed: true }],
    });
    expect(
      (
        await request(app)
          .get("/super-admin/system/sif")
          .set("Authorization", `Bearer ${token}`)
      ).status,
    ).toBe(403);
    mocks.permissions.mockResolvedValue({
      roleCode: "SUPER_ADMIN",
      permissions: [{ code: "system.monitor", allowed: false }],
    });
    expect(
      (
        await request(app)
          .get("/super-admin/system/sif")
          .set("Authorization", `Bearer ${token}`)
      ).status,
    ).toBe(403);
    expect(mocks.monitor).not.toHaveBeenCalled();
  });
  it("allows a permitted superadmin and disables response caching", async () => {
    const result = await request(app)
      .get("/super-admin/system/sif")
      .set(
        "Authorization",
        `Bearer ${signAccessToken(claims, "sifguru-admin")}`,
      );
    expect(result.status).toBe(200);
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(mocks.monitor).toHaveBeenCalledOnce();
  });
});
