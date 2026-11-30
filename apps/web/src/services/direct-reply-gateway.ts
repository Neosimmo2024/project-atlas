import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { actOnDirectReply, getDirectReply } from "@/services/direct-reply";
import type { TenantContext } from "@/types/domain";
type Input = Parameters<typeof actOnDirectReply>[2] | { action: "read" };
/** UI and mail worker are separate deployments. Only the user's short-lived session
 * is delegated; no service-role key or mailbox password is copied to the UI host. */
export async function replyGateway(ctx: TenantContext, taskId: string, input: Input): Promise<unknown> {
  if (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.QA_SUPABASE_SERVICE_ROLE_KEY) {
    return input.action === "read" ? getDirectReply(ctx, taskId) : actOnDirectReply(ctx, taskId, input);
  }
  const origin = process.env.ATLAS_REPLY_SERVICE_URL;
  if (!origin || !/^https:\/\/project-atlas-qa-beta-1-[a-z0-9-]+-neos-immo\.vercel\.app$/.test(origin)) throw new Error("REPLY_UNCONFIGURED");
  const db = await createSupabaseServerClient();
  const { data, error } = await db.auth.getSession();
  if (error || !data.session?.access_token) throw new Error("REPLY_FORBIDDEN");
  const response = await fetch(`${origin}/api/internal/mailbox/reply`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify({ taskId, ...input }), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(55000)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.code === "string" ? result.code : "REPLY_UNAVAILABLE");
  return result;
}
