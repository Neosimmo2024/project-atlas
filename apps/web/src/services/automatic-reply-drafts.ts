import "server-only";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";
import { REPLY_SOURCE, REPLY_TENANT_ID } from "@/features/mailbox/direct-reply";
import { automaticDraft, AUTO_DRAFT_VERSION, mayPrepareDraft } from "@/features/mailbox/automatic-draft";
import { verifiedReplyContext } from "@/services/verified-reply-context";

type Candidate = { id: string; metadata: Record<string, unknown>; updated_at: string; description: string | null };
/** Does not import a transport or call any send/preview/approval action. */
export async function prepareAutomaticReplyDrafts() {
  const db = createSupabaseServiceRoleClient();
  const candidates = await db.from("tasks").select("id,metadata,updated_at,description")
    .eq("tenant_id", REPLY_TENANT_ID).contains("metadata", { source: REPLY_SOURCE })
    .is("deleted_at", null).in("status", ["todo", "in_progress", "waiting"])
    .is("metadata->>reply_auto_version", null).order("created_at", { ascending: true }).limit(25);
  if (candidates.error) throw new Error("AUTO_DRAFT_UNAVAILABLE");
  const summary = { inspected: 0, prepared: 0, preserved: 0, excluded: 0, reviewRequired: 0, conflicts: 0, errors: 0, sent: 0 };
  for (const candidate of (candidates.data ?? []) as Candidate[]) {
    summary.inspected++;
    try {
      let metadata = candidate.metadata;
      let updatedAt = candidate.updated_at;
      let patch: Record<string, unknown>;
      let outcome: "prepared" | "preserved" | "excluded" | "reviewRequired";
      if (!mayPrepareDraft(metadata, candidate.description ?? "")) {
        patch = { reply_auto_state: "preserved" }; outcome = "preserved";
      } else {
        const context = await verifiedReplyContext(candidate.id);
        metadata = context.meta; updatedAt = context.task.updated_at;
        if (!mayPrepareDraft(metadata, context.task.description ?? "")) { summary.conflicts++; continue; }
        if (!["todo", "in_progress", "waiting"].includes(context.task.status)) { summary.conflicts++; continue; }
        if (context.blocked) {
          patch = { reply_auto_state: "excluded", reply_auto_intent: "contact_blocked", suggested_reply: "", reply_revision: 1 }; outcome = "excluded";
        } else {
          const active = await db.from("recruitment_email_sequences").select("id").eq("tenant_id", REPLY_TENANT_ID)
            .eq("person_id", context.task.person_id).in("lifecycle_status", ["scheduled", "running"]).limit(1);
          if (active.error) throw new Error("AUTO_DRAFT_UNAVAILABLE");
          if (active.data?.length) { summary.conflicts++; continue; }
          const suggestion = automaticDraft({ incoming: typeof context.evidence.reply_excerpt === "string" ? context.evidence.reply_excerpt : "",
            firstName: context.person.first_name, subject: context.subject });
          patch = { reply_auto_state: suggestion.state, reply_auto_intent: suggestion.intent,
            // Excluded machine drafts are cleared, but human drafts are never touched.
            suggested_reply: suggestion.body, reply_status: "draft", reply_revision: 1 };
          outcome = suggestion.state === "ready" ? "prepared" : suggestion.state === "excluded" ? "excluded" : "reviewRequired";
        }
      }
      const saved = await db.from("tasks").update({ metadata: { ...metadata, ...patch,
        reply_auto_version: AUTO_DRAFT_VERSION, reply_auto_prepared_at: new Date().toISOString() } })
        .eq("tenant_id", REPLY_TENANT_ID).eq("id", candidate.id).is("deleted_at", null)
        .in("status", ["todo", "in_progress", "waiting"]).eq("updated_at", updatedAt)
        .eq("metadata", JSON.stringify(metadata)).select("id").maybeSingle();
      if (saved.error) { summary.errors++; continue; }
      if (!saved.data) { summary.conflicts++; continue; }
      summary[outcome]++;
    } catch {
      // No message content, recipient or secret in operational logs. Retry transient errors next run.
      summary.errors++;
    }
  }
  return summary;
}
