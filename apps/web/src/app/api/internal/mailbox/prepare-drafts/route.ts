import { NextResponse } from "next/server";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";
import { prepareAutomaticReplyDrafts } from "@/services/automatic-reply-drafts";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    const authorization = request.headers.get("authorization") ?? "";
    if (!authorization.startsWith("Bearer ") || authorization.length < 39 || authorization.length > 8192) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const db = createSupabaseServiceRoleClient();
    const result = await db.rpc("verify_recruitment_cron_secret", { p_secret: authorization.slice(7).trim() });
    if (result.error || result.data !== true) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    // Request content cannot select a tenant, recipient, text or sending action.
    return NextResponse.json(await prepareAutomaticReplyDrafts(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Automatic draft preparation unavailable" }, { status: 503 });
  }
}
