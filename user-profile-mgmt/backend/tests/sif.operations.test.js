import { describe, it, expect, vi } from "vitest";
import { getSifOperations } from "../src/modules/superAdmin/sifOperations.service.js";

const config = {
  NODE_ENV: "development",
  SIF_API_BASE_URL: "http://127.0.0.1:3000",
  SIF_MONITOR_API_KEY: "private-monitor-key",
};

describe("SIF operations bridge", () => {
  it("does not fetch when monitoring is not configured", async () => {
    const fetchImpl = vi.fn();
    const result = await getSifOperations({ config: {}, fetchImpl });
    expect(result.status).toBe("configuration_required");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each([
    "http://user:pass@example.test",
    "http://example.test/path",
    "http://example.test/?token=secret",
  ])("rejects an unsafe server origin %s", async (url) => {
    const fetchImpl = vi.fn();
    const result = await getSifOperations({
      config: { ...config, SIF_API_BASE_URL: url },
      fetchImpl,
    });
    expect(result.status).toBe("configuration_required");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("requires HTTPS outside development and never follows redirects", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response("", { status: 401 }));
    expect(
      (
        await getSifOperations({
          config: { ...config, NODE_ENV: "production" },
          fetchImpl,
        })
      ).status,
    ).toBe("configuration_required");
    const result = await getSifOperations({ config, fetchImpl });
    expect(result.status).toBe("unauthorized");
    expect(fetchImpl).toHaveBeenCalledWith(
      new URL("http://127.0.0.1:3000/api/admin/operations"),
      expect.objectContaining({
        redirect: "error",
        headers: {
          Authorization: "Bearer private-monitor-key",
          Accept: "application/json",
        },
      }),
    );
    expect(JSON.stringify(result)).not.toContain(config.SIF_MONITOR_API_KEY);
  });
  it("does not expose upstream connection errors or incompatible payloads", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValue(new Error("password=secret database host"));
    const result = await getSifOperations({ config, fetchImpl });
    expect(result.status).toBe("unreachable");
    expect(JSON.stringify(result)).not.toContain("password=");
    fetchImpl.mockResolvedValue(
      Response.json({ success: true, data: { api: { password: "secret" } } }),
    );
    expect((await getSifOperations({ config, fetchImpl })).status).toBe(
      "invalid_response",
    );
  });
});
