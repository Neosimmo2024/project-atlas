import "server-only";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";
import { REPLY_TENANT_ID, REPLY_SOURCE, replySubject, validMessageId } from "@/features/mailbox/direct-reply";
import { automaticDraft } from "@/features/mailbox/automatic-draft";

/** Internal evidence lookup. Callers must authorize the session or the scheduled job first. */
export async function verifiedReplyContext(taskId: string) {
  const db = createSupabaseServiceRoleClient();
  const found = await db.from("tasks").select("id,person_id,project_id,interaction_id,relationship_id,organization_id,description,metadata,status,updated_at")
    .eq("tenant_id", REPLY_TENANT_ID).eq("id", taskId).is("deleted_at", null).contains("metadata", { source: REPLY_SOURCE }).maybeSingle();
  if (found.error || !found.data?.person_id) throw new Error("REPLY_NOT_FOUND");
  const task = found.data;
  const meta = task.metadata as Record<string, unknown>;
  if (!validMessageId(meta.inbound_message_id)) throw new Error("REPLY_INVALID_REFERENCE");
  // Verify the task against the inbound journal, including the actual From address.
  const inbound = await db.from("timeline_events").select("metadata")
    .eq("tenant_id", REPLY_TENANT_ID).eq("person_id", task.person_id).is("deleted_at", null)
    .in("metadata->>source", ["planethoster_imap", "brevo_inbound_parsing"])
    .contains("metadata", { inbound_message_id: meta.inbound_message_id, follow_up_task_id: taskId, reason: "candidate_reply" }).maybeSingle();
  const evidence = inbound.data?.metadata as Record<string, unknown> | undefined;
  if (inbound.error || typeof evidence?.from !== "string" || !/^[^<>\s@,;]+@[^<>\s@,;]+\.[^<>\s@,;]+$/.test(evidence.from)) throw new Error("REPLY_INVALID_RECIPIENT");
  const to = evidence.from.trim();
  let originalEmail: unknown;
  if (typeof meta.external_outbound_event_id === "string") {
    const original = await db.from("timeline_events").select("metadata").eq("tenant_id", REPLY_TENANT_ID)
      .eq("person_id", task.person_id).eq("id", meta.external_outbound_event_id).is("deleted_at", null)
      .contains("metadata", { source: "brevo_outbound_journal" }).maybeSingle();
    if (original.error) throw new Error("REPLY_INVALID_RECIPIENT");
    originalEmail = original.data?.metadata?.recipient_email;
  } else {
    const sequence = await db.from("recruitment_email_sequences").select("email,lifecycle_status").eq("tenant_id", REPLY_TENANT_ID)
      .eq("person_id", task.person_id).eq("id", String(meta.sequence_id)).maybeSingle();
    if (sequence.error || !sequence.data || !["stopped", "completed"].includes(sequence.data.lifecycle_status)) throw new Error("REPLY_SEQUENCE_NOT_STOPPED");
    originalEmail = sequence.data.email;
  }
  if (typeof originalEmail !== "string" || originalEmail.trim().toLowerCase() !== to.toLowerCase()) throw new Error("REPLY_INVALID_RECIPIENT");
  const person = await db.from("people").select("first_name,contact_allowed,do_not_contact,status").eq("tenant_id", REPLY_TENANT_ID).eq("id", task.person_id).maybeSingle();
  if (person.error || !person.data) throw new Error("REPLY_NOT_FOUND");
  const opposition = automaticDraft({ incoming: typeof evidence.reply_excerpt === "string" ? evidence.reply_excerpt : "" }).intent === "opposition";
  const blocked = !person.data.contact_allowed || person.data.do_not_contact || ["archived", "rejected"].includes(person.data.status) || task.status === "cancelled" || opposition;
  return { db, task, meta, to, blocked, person: person.data, evidence, subject: replySubject(evidence.subject), reference: meta.inbound_message_id };
}
