import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), createTransport: vi.fn(), verify: vi.fn(), sendMail: vi.fn(), close: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("nodemailer", () => ({ default: { createTransport: mocks.createTransport } }));
vi.mock("@/lib/supabase/service-role", () => ({ createSupabaseServiceRoleClient: () => ({ rpc: mocks.rpc }) }));
import { prepareReplyTransport } from "./direct-reply-smtp";
import { REPLY_TENANT_ID } from "@/features/mailbox/direct-reply";
const message = { to: "fixture@example.org", subject: "Re: Test", text: "Bonjour", html: "<p>Bonjour</p>", messageId: "<test@neos-immo.com>", inReplyTo: "<original@example.org>" };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockResolvedValue({ data: JSON.stringify({ password: "fixture-not-a-secret", enabled: true }) });
  mocks.createTransport.mockReturnValue({ verify: mocks.verify, sendMail: mocks.sendMail, close: mocks.close });
});
describe("SMTP replies", () => {
  it("verifies without sending, uses TLS and does not fetch arbitrary content", async () => {
    const transport = await prepareReplyTransport(REPLY_TENANT_ID); await transport.verify();
    expect(mocks.sendMail).not.toHaveBeenCalled();
    expect(mocks.createTransport).toHaveBeenCalledWith(expect.objectContaining({ host: "mail.neos-immo.com", port: 465, secure: true,
      disableFileAccess: true, disableUrlAccess: true, tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" }, logger: false }));
  });
  it("requires SMTP acceptance for the exact recipient and preserves thread headers", async () => {
    mocks.sendMail.mockResolvedValue({ accepted: [message.to], response: "250 queued" });
    const transport = await prepareReplyTransport(REPLY_TENANT_ID);
    expect(await transport.send(message)).toEqual({ status: "sent", messageId: message.messageId });
    expect(mocks.sendMail).toHaveBeenCalledWith(expect.objectContaining({ inReplyTo: message.inReplyTo, references: [message.inReplyTo], messageId: message.messageId }));
    mocks.sendMail.mockResolvedValue({ accepted: ["other@example.org"], response: "250 queued" });
    expect(await transport.send(message)).toEqual({ status: "unknown", messageId: null });
  });
  it.each([{ code: "EAUTH" }, { responseCode: 550 }, { responseCode: 451 }])("reports an explicit refusal as rejected", async error => {
    mocks.sendMail.mockRejectedValue(error); const transport = await prepareReplyTransport(REPLY_TENANT_ID);
    expect(await transport.send(message)).toEqual({ status: "rejected", messageId: null });
    expect(mocks.sendMail).toHaveBeenCalledOnce();
  });
  it("locks timeout ambiguity and never retries", async () => {
    mocks.sendMail.mockRejectedValue({ code: "ETIMEDOUT" }); const transport = await prepareReplyTransport(REPLY_TENANT_ID);
    expect(await transport.send(message)).toEqual({ status: "unknown", messageId: null }); expect(mocks.sendMail).toHaveBeenCalledOnce();
  });
  it("never includes raw credentials or provider errors in thrown configuration failures", async () => {
    mocks.verify.mockRejectedValue(new Error("secret fixture-not-a-secret")); const transport = await prepareReplyTransport(REPLY_TENANT_ID);
    await expect(transport.verify()).rejects.toThrow("REPLY_UNCONFIGURED");
    await expect(prepareReplyTransport("other")).rejects.toThrow("REPLY_FORBIDDEN");
  });
});
