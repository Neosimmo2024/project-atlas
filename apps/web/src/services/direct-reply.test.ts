import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ from: vi.fn(), verify: vi.fn(), send: vi.fn(), close: vi.fn(), prepare: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service-role", () => ({ createSupabaseServiceRoleClient: () => ({ from: mocks.from }) }));
vi.mock("@/services/direct-reply-smtp", () => ({ prepareReplyTransport: mocks.prepare }));
import { actOnDirectReply, getDirectReply } from "./direct-reply";
import { directReplyPreviewFragment, buildDirectReply, canReply, initialReplyDraft, REPLY_TENANT_ID, replySubject } from "@/features/mailbox/direct-reply";
import type { TenantContext } from "@/types/domain";
const ctx = { role: "owner", tenantId: REPLY_TENANT_ID, userId: "user" } as TenantContext;
const taskId = "10000000-0000-4000-8000-000000000001";
const metadata = { source: "recruitment_candidate_reply", inbound_message_id: "<incoming@example.org>", sequence_id: "sequence", reply_status: "draft", reply_revision: 0 };
const task = { id: taskId, person_id: "person", project_id: null, description: "Bonjour <script>bad</script>", status: "todo", updated_at: "2026-11-30T09:00:00Z", metadata };
function query(result: unknown) {
  const q: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "in", "contains", "update", "upsert", "limit"]) q[method] = vi.fn(() => q);
  q.maybeSingle = vi.fn(async () => result);
  q.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return q;
}
function results(...items: unknown[]) { items.forEach(item => mocks.from.mockReturnValueOnce(query(item))); }
function context(overrides: { task?: unknown; from?: string; person?: unknown; sequence?: unknown } = {}) {
  results({ data: overrides.task ?? task }, { data: { metadata: { from: overrides.from ?? "reply@example.org", subject: "Re: Test" } } },
    { data: overrides.sequence ?? { email: "reply@example.org", lifecycle_status: "stopped" } },
    { data: overrides.person ?? { contact_allowed: true, do_not_contact: false, status: "contacted" } });
}
async function preview() {
  context();
  return (await actOnDirectReply(ctx, taskId, { action: "preview", body: "Message relu", revision: 0 })).preview!.hash;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.prepare.mockResolvedValue({ verify: mocks.verify, send: mocks.send, close: mocks.close });
  mocks.send.mockResolvedValue({ status: "sent", messageId: "<accepted@example.org>" });
});
describe("direct reply safety and user flow", () => {
  it("checks SMTP authentication without claiming or sending a message", async () => {
    context();
    expect(await actOnDirectReply(ctx, taskId, { action: "check", body: "", revision: 0 })).toEqual({ connection: "verified" });
    expect(mocks.verify).toHaveBeenCalledOnce(); expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.from).toHaveBeenCalledTimes(4);
  });
  it("loads a draft read-only, without contacting the provider", async () => {
    context();
    expect(await getDirectReply(ctx, taskId)).toMatchObject({ to: "reply@example.org", subject: "Re: Test", status: "draft", blocked: false });
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("uses the verified sender and original message with the full signature, then records acceptance", async () => {
    const hash = await preview(); context();
    results({ data: [] }, { data: { id: taskId } }, { data: { id: taskId } }, { error: null });
    const result = await actOnDirectReply(ctx, taskId, { action: "send", body: "Message relu", revision: 0, previewHash: hash, confirmation: "approve_exact_reply" });
    expect(result).toEqual({ status: "sent", revision: 1, journalPending: false });
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: "reply@example.org", inReplyTo: "<incoming@example.org>", html: expect.stringContaining("Logo NEOS") }));
    const journalQuery = mocks.from.mock.results.at(-1)!.value;
    expect(journalQuery.upsert).toHaveBeenCalledWith(expect.objectContaining({ person_id: "person", task_id: taskId, event_type: "recruitment_email_sent", metadata: expect.objectContaining({ provider_message_id: "<accepted@example.org>", reply_status: "sent" }) }), expect.anything());
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it("saves even an empty draft without an email or campaign mutation", async () => {
    context(); results({ data: { id: taskId } });
    expect(await actOnDirectReply(ctx, taskId, { action: "save", body: "", revision: 0 })).toEqual({ status: "draft", revision: 1 });
    expect(mocks.prepare).not.toHaveBeenCalled();
    const last = mocks.from.mock.results.at(-1)!.value;
    expect(last.update).toHaveBeenCalledWith({ metadata: expect.objectContaining({ reply_status: "draft", reply_revision: 1, suggested_reply: "" }) });
    expect(last.eq).toHaveBeenCalledWith("metadata", JSON.stringify(metadata));
  });
  it("rejects stale drafts, repeated sends and missing exact preview approval", async () => {
    context(); await expect(actOnDirectReply(ctx, taskId, { action: "save", body: "x", revision: 1 })).rejects.toThrow("REPLY_LOCKED");
    context(); await expect(actOnDirectReply(ctx, taskId, { action: "send", body: "x", revision: 0 })).rejects.toThrow("REPLY_NOT_APPROVED");
    const hash = await preview(); context();
    await expect(actOnDirectReply(ctx, taskId, { action: "send", body: "changed", revision: 0, previewHash: hash, confirmation: "approve_exact_reply" })).rejects.toThrow("REPLY_NOT_APPROVED");
    for (const status of ["sent", "sending", "unknown", "rejected"]) {
      context({ task: { ...task, metadata: { ...metadata, reply_status: status } } });
      await expect(actOnDirectReply(ctx, taskId, { action: "save", body: "x", revision: 0 })).rejects.toThrow("REPLY_LOCKED");
    }
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("blocks other tenants and non-owner roles before any data access", async () => {
    for (const context of [{ ...ctx, role: "recruiter" }, { ...ctx, tenantId: "other" }]) {
      await expect(getDirectReply(context as TenantContext, taskId)).rejects.toThrow("REPLY_FORBIDDEN");
    }
    expect(mocks.from).not.toHaveBeenCalled();
    expect(canReply({ role: "reader", tenantId: REPLY_TENANT_ID })).toBe(false);
  });
  it("requires inbound evidence, original recipient match and a stopped sequence", async () => {
    results({ data: task }, { data: null });
    await expect(getDirectReply(ctx, taskId)).rejects.toThrow("REPLY_INVALID_RECIPIENT");
    results({ data: task }, { data: { metadata: { from: "evil@example.net" } } }, { data: { email: "reply@example.org", lifecycle_status: "stopped" } });
    await expect(getDirectReply(ctx, taskId)).rejects.toThrow("REPLY_INVALID_RECIPIENT");
    results({ data: task }, { data: { metadata: { from: "reply@example.org" } } }, { data: { email: "reply@example.org", lifecycle_status: "scheduled" } });
    await expect(getDirectReply(ctx, taskId)).rejects.toThrow("REPLY_SEQUENCE_NOT_STOPPED");
  });
  it("verifies external campaign replies against their outbound journal", async () => {
    results({ data: { ...task, metadata: { ...metadata, sequence_id: null, external_outbound_event_id: "external" } } },
      { data: { metadata: { from: "reply@example.org", subject: "Campaign" } } },
      { data: { metadata: { recipient_email: "reply@example.org" } } }, { data: { contact_allowed: true, do_not_contact: false } });
    expect(await getDirectReply(ctx, taskId)).toMatchObject({ to: "reply@example.org" });
  });
  it("blocks oppositions, archived contacts and active follow-ups", async () => {
    const hash = await preview();
    for (const person of [{ contact_allowed: false }, { contact_allowed: true, do_not_contact: true }, { contact_allowed: true, status: "archived" }, { contact_allowed: true, status: "rejected" }]) {
      context({ person });
      await expect(actOnDirectReply(ctx, taskId, { action: "send", body: "Message relu", revision: 0, previewHash: hash, confirmation: "approve_exact_reply" })).rejects.toThrow("REPLY_CONTACT_BLOCKED");
    }
    context(); results({ data: [{ id: "other-sequence" }] });
    await expect(actOnDirectReply(ctx, taskId, { action: "send", body: "Message relu", revision: 0, previewHash: hash, confirmation: "approve_exact_reply" })).rejects.toThrow("REPLY_SEQUENCE_NOT_STOPPED");
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("cannot send when another request wins the durable claim", async () => {
    const hash = await preview(); context(); results({ data: [] }, { data: null });
    await expect(actOnDirectReply(ctx, taskId, { action: "send", body: "Message relu", revision: 0, previewHash: hash, confirmation: "approve_exact_reply" })).rejects.toThrow("REPLY_LOCKED");
    expect(mocks.send).not.toHaveBeenCalled(); expect(mocks.close).toHaveBeenCalled();
  });
  it("does not claim a message on SMTP verification failure", async () => {
    const hash = await preview(); context(); results({ data: [] }); mocks.verify.mockRejectedValue(new Error("REPLY_UNCONFIGURED"));
    await expect(actOnDirectReply(ctx, taskId, { action: "send", body: "Message relu", revision: 0, previewHash: hash, confirmation: "approve_exact_reply" })).rejects.toThrow("REPLY_UNCONFIGURED");
    expect(mocks.send).not.toHaveBeenCalled(); expect(mocks.close).toHaveBeenCalled();
  });
  it("records uncertain outcomes without completing the task or retrying", async () => {
    const hash = await preview(); context(); results({ data: [] }, { data: { id: taskId } }, { data: { id: taskId } }, { error: null });
    mocks.send.mockResolvedValue({ status: "unknown", messageId: null });
    expect(await actOnDirectReply(ctx, taskId, { action: "send", body: "Message relu", revision: 0, previewHash: hash, confirmation: "approve_exact_reply" })).toMatchObject({ status: "unknown" });
    expect(mocks.send).toHaveBeenCalledOnce();
    const final = mocks.from.mock.results.at(-2)!.value;
    expect(final.update).toHaveBeenCalledWith({ metadata: expect.objectContaining({ reply_status: "unknown" }) });
  });
  it("keeps the durable lock if saving the provider result fails", async () => {
    const hash = await preview(); context(); results({ data: [] }, { data: { id: taskId } }, { error: { message: "db" } });
    await expect(actOnDirectReply(ctx, taskId, { action: "send", body: "Message relu", revision: 0, previewHash: hash, confirmation: "approve_exact_reply" })).rejects.toThrow("REPLY_RESULT_UNCERTAIN");
    expect(mocks.send).toHaveBeenCalledOnce();
  });
  it("reports a missing chronology entry without losing confirmed acceptance", async () => {
    const hash = await preview(); context(); results({ data: [] }, { data: { id: taskId } }, { data: { id: taskId } }, { error: { message: "db" } });
    expect(await actOnDirectReply(ctx, taskId, { action: "send", body: "Message relu", revision: 0, previewHash: hash, confirmation: "approve_exact_reply" })).toMatchObject({ status: "sent", journalPending: true });
  });
  it("escapes untrusted content, preserves threading subject and uses the full signature once", () => {
    const content = buildDirectReply("<img src=x onerror=alert(1)>", "<script>no</script>");
    expect(content.html).not.toContain("<script>"); expect(content.html).toContain("&lt;img");
    const previewHtml = directReplyPreviewFragment(content.html);
    expect(previewHtml).not.toContain("<script>"); expect(previewHtml).not.toContain("<a ");
    expect(previewHtml).toContain("data:image/png;base64,");
    expect(content.html).toContain("linkedin.com/in/renatoponzio"); expect(content.html).toContain("Logo NEOS");
    expect(replySubject("Re: RE: Test\r\nBcc:evil")).toBe("Re: Test  Bcc:evil");
    expect(initialReplyDraft({ suggested_reply: "Bonjour\nRenato Ponzio\nPrésident NEOS IMMO", reply_revision: 0 })).toBe("Bonjour");
  });
});
