import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ from: vi.fn(), context: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service-role", () => ({ createSupabaseServiceRoleClient: () => ({ from: mocks.from }) }));
vi.mock("@/services/verified-reply-context", () => ({ verifiedReplyContext: mocks.context }));
import { prepareAutomaticReplyDrafts } from "./automatic-reply-drafts";
import { REPLY_TENANT_ID } from "@/features/mailbox/direct-reply";
const task = { id: "task", metadata: {}, updated_at: "old", description: "Réponse reçue : Disponible pour un appel", status: "todo", person_id: "person" };
function query(data: unknown, error: unknown = null) {
  const q: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "contains", "in", "order", "limit", "update"]) q[method] = vi.fn(() => q);
  q.maybeSingle = vi.fn(async () => ({ data, error }));
  q.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error }).then(resolve);
  return q;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.context.mockResolvedValue({ task, meta: {}, blocked: false, evidence: { reply_excerpt: "Disponible pour un appel" }, person: { first_name: "Camille" }, subject: "Re: Rendez-vous" });
});
describe("background draft preparation", () => {
  it("prepares and saves a verified draft with an atomic revision check, never sends", async () => {
    const scan = query([task]); const save = query({ id: task.id });
    mocks.from.mockReturnValueOnce(scan).mockReturnValueOnce(query([])).mockReturnValueOnce(save);
    expect(await prepareAutomaticReplyDrafts()).toMatchObject({ prepared: 1, sent: 0, errors: 0 });
    expect(scan.eq).toHaveBeenCalledWith("tenant_id", REPLY_TENANT_ID);
    expect(scan.in).toHaveBeenCalledWith("status", ["todo", "in_progress", "waiting"]);
    expect(save.update).toHaveBeenCalledWith({ metadata: expect.objectContaining({ reply_auto_state: "ready", reply_revision: 1, reply_status: "draft", suggested_reply: expect.stringContaining("Bonjour Camille") }) });
    expect(save.eq).toHaveBeenCalledWith("updated_at", "old"); expect(save.eq).toHaveBeenCalledWith("metadata", "{}");
  });
  it("preserves a modified draft without regenerating its content", async () => {
    const metadata = { suggested_reply: "Texte personnel", reply_revision: 1 }; const save = query({ id: task.id });
    mocks.from.mockReturnValueOnce(query([{ ...task, metadata }])).mockReturnValueOnce(save);
    expect(await prepareAutomaticReplyDrafts()).toMatchObject({ preserved: 1, prepared: 0, sent: 0 });
    expect(mocks.context).not.toHaveBeenCalled();
    expect(save.update).toHaveBeenCalledWith({ metadata: expect.objectContaining({ ...metadata, reply_auto_state: "preserved" }) });
  });
  it("does not overwrite a concurrent edit or a task closed during processing", async () => {
    mocks.from.mockReturnValueOnce(query([task])).mockReturnValueOnce(query([])).mockReturnValueOnce(query(null));
    expect(await prepareAutomaticReplyDrafts()).toMatchObject({ conflicts: 1, prepared: 0 });
    mocks.context.mockResolvedValueOnce({ task: { ...task, status: "completed" }, meta: {} });
    mocks.from.mockReturnValueOnce(query([task]));
    expect(await prepareAutomaticReplyDrafts()).toMatchObject({ conflicts: 1, prepared: 0 });
  });
  it("does not act on mismatched evidence or restart active campaigns", async () => {
    mocks.context.mockRejectedValueOnce(new Error("REPLY_INVALID_RECIPIENT")); mocks.from.mockReturnValueOnce(query([task]));
    expect(await prepareAutomaticReplyDrafts()).toMatchObject({ errors: 1, prepared: 0 });
    mocks.from.mockReturnValueOnce(query([task])).mockReturnValueOnce(query([{ id: "active" }]));
    expect(await prepareAutomaticReplyDrafts()).toMatchObject({ conflicts: 1, prepared: 0 });
  });
  it("excludes STOP and clears only an untouched machine suggestion", async () => {
    mocks.context.mockResolvedValueOnce({ task, meta: {}, blocked: true }); const save = query({ id: task.id });
    mocks.from.mockReturnValueOnce(query([task])).mockReturnValueOnce(save);
    expect(await prepareAutomaticReplyDrafts()).toMatchObject({ excluded: 1, sent: 0 });
    expect(save.update).toHaveBeenCalledWith({ metadata: expect.objectContaining({ suggested_reply: "", reply_auto_state: "excluded" }) });
  });
  it("is idempotent once the scan has no remaining eligible messages", async () => {
    mocks.from.mockReturnValueOnce(query([]));
    expect(await prepareAutomaticReplyDrafts()).toMatchObject({ inspected: 0, prepared: 0, sent: 0 });
    expect(mocks.context).not.toHaveBeenCalled();
  });
});
