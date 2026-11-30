import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), prepare: vi.fn() }));
vi.mock("@/lib/supabase/service-role", () => ({ createSupabaseServiceRoleClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/services/automatic-reply-drafts", () => ({ prepareAutomaticReplyDrafts: mocks.prepare }));
import { POST } from "./route";
beforeEach(() => { vi.resetAllMocks(); mocks.rpc.mockResolvedValue({ data: true }); mocks.prepare.mockResolvedValue({ prepared: 1, sent: 0 }); });
describe("scheduled preparation boundary", () => {
  it("rejects missing or invalid credentials before preparing any draft", async () => {
    expect((await POST(new Request("https://atlas.test/api/internal/mailbox/prepare-drafts", { method: "POST" }))).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValueOnce({ data: false });
    expect((await POST(new Request("https://atlas.test", { method: "POST", headers: { authorization: `Bearer ${"x".repeat(32)}` } }))).status).toBe(401);
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("ignores caller-supplied send actions, recipients and tenant overrides", async () => {
    const response = await POST(new Request("https://atlas.test", { method: "POST", headers: { authorization: `Bearer ${"x".repeat(32)}` }, body: JSON.stringify({ action: "send", tenantId: "other", recipient: "other@example.org" }) }));
    expect(await response.json()).toEqual({ prepared: 1, sent: 0 }); expect(mocks.prepare).toHaveBeenCalledExactlyOnceWith();
  });
  it("does not reveal internal errors or secret values", async () => {
    mocks.rpc.mockRejectedValueOnce(new Error("secret value"));
    const response = await POST(new Request("https://atlas.test", { method: "POST", headers: { authorization: `Bearer ${"x".repeat(32)}` } }));
    expect(response.status).toBe(503); expect(await response.text()).not.toContain("secret value");
  });
});
