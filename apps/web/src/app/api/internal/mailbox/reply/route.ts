import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { actOnDirectReply, getDirectReply } from "@/services/direct-reply";
import { replyFailure } from "@/services/direct-reply-errors";
import { canReply, REPLY_MAX_LENGTH, REPLY_TENANT_ID } from "@/features/mailbox/direct-reply";
import type { TenantContext } from "@/types/domain";
export const runtime = "nodejs";
export const maxDuration = 60;
const schema = z.discriminatedUnion("action", [
  z.object({ taskId: z.string().uuid(), action: z.literal("read") }).strict(),
  z.object({ taskId: z.string().uuid(), action: z.enum(["save", "preview", "send", "check"]), body: z.string().max(REPLY_MAX_LENGTH),
    revision: z.number().int().nonnegative(), confirmation: z.string().optional(), previewHash: z.string().optional() }).strict()
]);
export async function POST(request: Request) {
  try {
    if (!request.headers.get("content-type")?.includes("application/json")) throw new Error("REPLY_FORBIDDEN");
    const authorization = request.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ") || authorization.length > 8192) throw new Error("REPLY_FORBIDDEN");
    // Validate the token with Supabase; never trust caller-supplied tenant/user/role.
    const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: authorization } }
    });
    const auth = await client.auth.getUser(authorization.slice(7));
    if (auth.error || !auth.data.user) throw new Error("REPLY_FORBIDDEN");
    const member = await client.from("tenant_users").select("roles(slug)").eq("tenant_id", REPLY_TENANT_ID)
      .eq("user_id", auth.data.user.id).eq("status", "active").maybeSingle();
    const roles = member.data?.roles as unknown as { slug?: string } | { slug?: string }[] | null;
    const role = Array.isArray(roles) ? roles[0]?.slug : roles?.slug;
    if (member.error || !role || !canReply({ tenantId: REPLY_TENANT_ID, role })) throw new Error("REPLY_FORBIDDEN");
    const ctx: TenantContext = { tenantId: REPLY_TENANT_ID, tenant: { id: REPLY_TENANT_ID, name: "NEOS IMMO" }, userId: auth.data.user.id, role: role as TenantContext["role"] };
    const raw = await request.text();
    if (raw.length > 65000) throw new Error("REPLY_INVALID");
    let value: unknown;
    try { value = JSON.parse(raw); } catch { throw new Error("REPLY_INVALID"); }
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new Error("REPLY_INVALID");
    const { taskId, ...input } = parsed.data;
    const result = input.action === "read" ? await getDirectReply(ctx, taskId) : await actOnDirectReply(ctx, taskId, input);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return replyFailure(error); }
}
