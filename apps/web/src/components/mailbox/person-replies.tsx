import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { canReply, REPLY_SOURCE, REPLY_STATUS_LABELS } from "@/features/mailbox/direct-reply";
import type { TenantContext } from "@/types/domain";
export async function PersonReplies({ context, personId, interactionId }: { context: TenantContext; personId: string; interactionId?: string }) {
  if (!canReply(context)) return null;
  const db = await createSupabaseServerClient();
  let query = db.from("tasks").select("id,title,metadata").eq("tenant_id", context.tenantId).eq("person_id", personId)
    .is("deleted_at", null).contains("metadata", { source: REPLY_SOURCE });
  if (interactionId) query = query.eq("interaction_id", interactionId);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(20);
  if (error) return <p role="status">Les réponses e-mail ne peuvent pas être chargées pour le moment.</p>;
  if (!data?.length) return null;
  return <section className="card stack"><h2>Conversations par e-mail</h2>{data.map(task => <div className="stack" key={task.id}>
    <p><strong>{String(task.metadata?.subject ?? task.title)}</strong> — {REPLY_STATUS_LABELS[String(task.metadata?.reply_status ?? "draft")] ?? "À vérifier"}</p>
    <Link className="button subtle-button" href={`/tasks/${task.id}#repondre`}>{(task.metadata?.reply_status ?? "draft") === "draft" ? "Répondre depuis Atlas" : "Voir la réponse"}</Link>
  </div>)}</section>;
}
