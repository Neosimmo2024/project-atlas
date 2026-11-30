import { NextResponse } from "next/server";
import { z } from "zod";
import { getTenantContext } from "@/repositories/tenant-context";
import { replyGateway } from "@/services/direct-reply-gateway";
import { replyFailure } from "@/services/direct-reply-errors";
import { canReply, REPLY_MAX_LENGTH } from "@/features/mailbox/direct-reply";
export const runtime = "nodejs";
export const maxDuration = 60;
const schema = z.object({ action: z.enum(["save", "preview", "send", "check"]), body: z.string().max(REPLY_MAX_LENGTH),
  revision: z.number().int().nonnegative(), confirmation: z.string().optional(), previewHash: z.string().optional() }).strict();
async function context(id: string) {
  const ctx = await getTenantContext();
  if (!ctx || !canReply(ctx)) throw new Error("REPLY_FORBIDDEN");
  if (!z.string().uuid().safeParse(id).success) throw new Error("REPLY_NOT_FOUND");
  return ctx;
}
export async function GET(_request: Request, route: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await route.params;
    return NextResponse.json(await replyGateway(await context(id), id, { action: "read" }), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return replyFailure(error); }
}
export async function POST(request: Request, route: { params: Promise<{ id: string }> }) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin || !request.headers.get("content-type")?.includes("application/json")) throw new Error("REPLY_FORBIDDEN");
    const { id } = await route.params;
    const ctx = await context(id);
    const raw = await request.text();
    if (raw.length > 65000) throw new Error("REPLY_INVALID");
    let input: unknown;
    try { input = JSON.parse(raw); } catch { throw new Error("REPLY_INVALID"); }
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new Error("REPLY_INVALID");
    return NextResponse.json(await replyGateway(ctx, id, parsed.data), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return replyFailure(error); }
}
