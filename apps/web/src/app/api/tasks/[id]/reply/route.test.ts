import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ context: vi.fn(), gateway: vi.fn() }));
vi.mock("@/repositories/tenant-context", () => ({ getTenantContext: mocks.context }));
vi.mock("@/services/direct-reply-gateway", () => ({ replyGateway: mocks.gateway }));
import { GET, POST } from "./route";
import { REPLY_TENANT_ID } from "@/features/mailbox/direct-reply";
const route = { params: Promise.resolve({ id: "10000000-0000-4000-8000-000000000001" }) };
function request(body: unknown, origin = "https://atlas.example") {
  return new Request("https://atlas.example/api/tasks/10000000-0000-4000-8000-000000000001/reply", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
}
beforeEach(() => { vi.resetAllMocks(); mocks.context.mockResolvedValue({ tenantId: REPLY_TENANT_ID, role: "owner" }); });
describe("reply API boundaries", () => {
  it("rejects cross-origin requests before inspecting any data", async () => {
    expect((await POST(request({ action: "send" }, "https://attacker.example"), route)).status).toBe(403);
    expect(mocks.context).not.toHaveBeenCalled(); expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it("rejects anonymous, reader and foreign tenant access", async () => {
    for (const ctx of [null, { tenantId: REPLY_TENANT_ID, role: "reader" }, { tenantId: "other", role: "owner" }]) {
      mocks.context.mockResolvedValue(ctx); expect((await GET(new Request("https://atlas.example"), route)).status).toBe(403);
    }
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it("does not accept a recipient or a tenant from the browser", async () => {
    expect((await POST(request({ action: "send", body: "Test", revision: 0, to: "evil@example.net" }), route)).status).toBe(400);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it("loads without sending and returns private no-store responses", async () => {
    mocks.gateway.mockResolvedValue({ status: "draft" });
    const response = await GET(new Request("https://atlas.example"), route);
    expect(response.status).toBe(200); expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.gateway).toHaveBeenCalledWith(expect.anything(), expect.anything(), { action: "read" });
  });
  it("does not disclose internal errors", async () => {
    mocks.gateway.mockRejectedValue(new Error("password: hidden"));
    const response = await POST(request({ action: "preview", body: "Test", revision: 0 }), route);
    expect(response.status).toBe(503); expect(await response.text()).not.toContain("hidden");
  });
});
