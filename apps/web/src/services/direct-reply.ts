import "server-only";
import { createHash } from "node:crypto";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";
import { buildDirectReply, canReply, initialReplyDraft, REPLY_MAX_LENGTH, REPLY_SENDER, REPLY_SOURCE, replySubject, validMessageId } from "@/features/mailbox/direct-reply";
import { prepareReplyTransport } from "@/services/direct-reply-smtp";
import type { TenantContext } from "@/types/domain";

type Input = { action: "save" | "preview" | "send" | "check"; body: string; revision: number; confirmation?: string; previewHash?: string };
async function replyContext(ctx: TenantContext, taskId: string) {
  if (!canReply(ctx)) throw new Error("REPLY_FORBIDDEN");
  const db = createSupabaseServiceRoleClient();
  const found = await db.from("tasks").select("id,person_id,project_id,interaction_id,relationship_id,organization_id,description,metadata,status,updated_at")
    .eq("tenant_id", ctx.tenantId).eq("id", taskId).is("deleted_at", null).contains("metadata", { source: REPLY_SOURCE }).maybeSingle();
  if (found.error || !found.data?.person_id) throw new Error("REPLY_NOT_FOUND");
  const task = found.data;
  const meta = task.metadata as Record<string, unknown>;
  if (!validMessageId(meta.inbound_message_id)) throw new Error("REPLY_INVALID_REFERENCE");
  // Verify the task against the inbound journal, including the actual From address.
  const inbound = await db.from("timeline_events").select("metadata")
    .eq("tenant_id", ctx.tenantId).eq("person_id", task.person_id).is("deleted_at", null)
    .in("metadata->>source", ["planethoster_imap", "brevo_inbound_parsing"])
    .contains("metadata", { inbound_message_id: meta.inbound_message_id, follow_up_task_id: taskId, reason: "candidate_reply" }).maybeSingle();
  const evidence = inbound.data?.metadata as Record<string, unknown> | undefined;
  if (inbound.error || typeof evidence?.from !== "string" || !/^[^<>\s@,;]+@[^<>\s@,;]+\.[^<>\s@,;]+$/.test(evidence.from)) throw new Error("REPLY_INVALID_RECIPIENT");
  const to = evidence.from.trim();
  let originalEmail: unknown;
  if (typeof meta.external_outbound_event_id === "string") {
    const original = await db.from("timeline_events").select("metadata").eq("tenant_id", ctx.tenantId)
      .eq("person_id", task.person_id).eq("id", meta.external_outbound_event_id).is("deleted_at", null)
      .contains("metadata", { source: "brevo_outbound_journal" }).maybeSingle();
    if (original.error) throw new Error("REPLY_INVALID_RECIPIENT");
    originalEmail = original.data?.metadata?.recipient_email;
  } else {
    const sequence = await db.from("recruitment_email_sequences").select("email,lifecycle_status").eq("tenant_id", ctx.tenantId)
      .eq("person_id", task.person_id).eq("id", String(meta.sequence_id)).maybeSingle();
    if (sequence.error || !sequence.data || !["stopped", "completed"].includes(sequence.data.lifecycle_status)) throw new Error("REPLY_SEQUENCE_NOT_STOPPED");
    originalEmail = sequence.data.email;
  }
  if (typeof originalEmail !== "string" || originalEmail.trim().toLowerCase() !== to.toLowerCase()) throw new Error("REPLY_INVALID_RECIPIENT");
  const person = await db.from("people").select("contact_allowed,do_not_contact,status").eq("tenant_id", ctx.tenantId).eq("id", task.person_id).maybeSingle();
  if (person.error || !person.data) throw new Error("REPLY_NOT_FOUND");
  const blocked = !person.data.contact_allowed || person.data.do_not_contact || ["archived", "rejected"].includes(person.data.status) || task.status === "cancelled";
  return { db, task, meta, to, blocked, subject: replySubject(evidence.subject), reference: meta.inbound_message_id };
}
export async function getDirectReply(ctx: TenantContext, taskId: string) {
  const { task, meta, to, blocked, subject } = await replyContext(ctx, taskId);
  return { taskId, to, subject, sender: REPLY_SENDER, incoming: task.description ?? "",
    body: initialReplyDraft(meta), revision: Number(meta.reply_revision ?? 0), status: String(meta.reply_status ?? "draft"), blocked,
    sentAt: typeof meta.reply_sent_at === "string" ? meta.reply_sent_at : null,
    provider: typeof meta.reply_provider === "string" ? meta.reply_provider : "brevo",
    verifyCampaign: meta.match_confidence === "recipient_subject_review", campaignName: typeof meta.campaign_name === "string" ? meta.campaign_name : null };
}
export async function actOnDirectReply(ctx: TenantContext, taskId: string, input: Input) {
  if (typeof input.body !== "string" || input.body.length > REPLY_MAX_LENGTH || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(input.body) || !Number.isSafeInteger(input.revision) || input.revision < 0 || (["preview", "send"].includes(input.action) && !input.body.trim())) throw new Error("REPLY_INVALID");
  const { db, task, meta, to, blocked, subject, reference } = await replyContext(ctx, taskId);
  if (input.action === "check") {
    const transport = await prepareReplyTransport(ctx.tenantId);
    try { await transport.verify(); return { connection: "verified" }; }
    finally { transport.close(); }
  }
  const revision = Number(meta.reply_revision ?? 0);
  if ((meta.reply_status ?? "draft") !== "draft" || input.revision !== revision) throw new Error("REPLY_LOCKED");
  const body = input.body.trim();
  const content = buildDirectReply(body, task.description ?? "");
  const hash = createHash("sha256").update(JSON.stringify({ taskId, revision, to, subject, reference, ...content })).digest("hex");
  if (input.action === "preview") return { status: "draft", revision, preview: { html: content.html, to, subject, sender: REPLY_SENDER, hash } };
  if (input.action === "send" && (input.confirmation !== "approve_exact_reply" || input.previewHash !== hash)) throw new Error("REPLY_NOT_APPROVED");
  if (input.action === "send" && blocked) throw new Error("REPLY_CONTACT_BLOCKED");
  // The inbox worker stops sequences upon receipt. Never restart or silently alter a campaign here.
  if (input.action === "send") {
    const active = await db.from("recruitment_email_sequences").select("id").eq("tenant_id", ctx.tenantId).eq("person_id", task.person_id)
      .in("lifecycle_status", ["scheduled", "running"]).limit(1);
    if (active.error || active.data?.length) throw new Error("REPLY_SEQUENCE_NOT_STOPPED");
  }
  const transport = input.action === "send" ? await prepareReplyTransport(ctx.tenantId) : null;
  try {
    // An authentication failure is discovered before the durable send claim; no message is sent by verify().
    if (transport) await transport.verify();
    const messageId = `<atlas-reply.${taskId}@neos-immo.com>`;
    const next = { ...meta, suggested_reply: body, reply_revision: revision + 1,
      reply_status: input.action === "save" ? "draft" : "sending", reply_reviewed_by: ctx.userId,
      reply_reviewed_at: new Date().toISOString(), ...(transport ? { reply_provider: "planethoster_smtp", reply_attempt_message_id: messageId, reply_recipient: to, reply_subject: subject, reply_html: content.html } : {}) };
    // Full metadata compare protects legacy records too, and coordinates with the existing worker reply module.
    const claim = await db.from("tasks").update({ metadata: next }).eq("tenant_id", ctx.tenantId).eq("id", taskId)
      .is("deleted_at", null).eq("updated_at", task.updated_at).eq("metadata", JSON.stringify(meta)).select("id").maybeSingle();
    if (claim.error || !claim.data) throw new Error("REPLY_LOCKED");
    if (!transport) return { status: "draft", revision: revision + 1 };
    const outcome = await transport.send({ to, subject, ...content, messageId, inReplyTo: reference });
    const sentAt = outcome.status === "sent" ? new Date().toISOString() : null;
    const saved = await db.from("tasks").update({ metadata: { ...next, reply_status: outcome.status,
      reply_provider_message_id: outcome.messageId, reply_sent_at: sentAt },
      ...(sentAt ? { status: "completed", completed_at: sentAt } : {}) })
      .eq("tenant_id", ctx.tenantId).eq("id", taskId).contains("metadata", { reply_revision: revision + 1, reply_status: "sending" }).select("id").maybeSingle();
    if (saved.error || !saved.data) throw new Error("REPLY_RESULT_UNCERTAIN");
    const journal = await db.from("timeline_events").upsert({ tenant_id: ctx.tenantId,
      event_type: sentAt ? "recruitment_email_sent" : "recruitment_email_error",
      title: sentAt ? "Réponse manuelle acceptée par le serveur d’envoi" : "Réponse manuelle : envoi à vérifier",
      description: `${subject}\n\n${body}`, occurred_at: sentAt ?? new Date().toISOString(), created_by: ctx.userId,
      person_id: task.person_id, task_id: taskId, project_id: task.project_id, source_type: "task", source_id: taskId,
      visibility: "tenant", idempotency_key: `atlas-direct-reply:${taskId}`,
      metadata: { source: "atlas_direct_reply", channel: "planethoster_smtp", provider_message_id: outcome.messageId,
        inbound_message_id: reference, recipient_email: to, subject, reply_status: outcome.status }
    }, { onConflict: "tenant_id,idempotency_key", ignoreDuplicates: true });
    return { status: outcome.status, revision: revision + 1, journalPending: Boolean(journal.error) };
  } finally { transport?.close(); }
}
