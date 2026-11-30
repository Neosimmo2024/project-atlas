import "server-only";
import nodemailer from "nodemailer";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/service-role";
import { REPLY_SENDER, REPLY_TENANT_ID } from "@/features/mailbox/direct-reply";

export type ReplyMessage = { to: string; subject: string; text: string; html: string; messageId: string; inReplyTo: string };
export type ReplySendOutcome = { status: "sent" | "rejected" | "unknown"; messageId: string | null };
export async function prepareReplyTransport(tenantId: string) {
  if (tenantId !== REPLY_TENANT_ID) throw new Error("REPLY_FORBIDDEN");
  const db = createSupabaseServiceRoleClient();
  const config = await db.rpc("get_vault_secret_value", { p_name: `atlas_planet_mailbox_${tenantId}` });
  if (config.error || !config.data) throw new Error("REPLY_UNCONFIGURED");
  let password: unknown;
  try { password = (JSON.parse(config.data as string) as { password?: unknown }).password; } catch { /* Do not expose vault content. */ }
  if (typeof password !== "string" || !password) throw new Error("REPLY_UNCONFIGURED");
  const transport = nodemailer.createTransport({
    host: "mail.neos-immo.com", port: 465, secure: true,
    auth: { user: REPLY_SENDER, pass: password }, tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true
  });
  return {
    async verify() { try { await transport.verify(); } catch { throw new Error("REPLY_UNCONFIGURED"); } },
    async send(message: ReplyMessage): Promise<ReplySendOutcome> {
      try {
        const result = await transport.sendMail({
          from: { name: "Renato Ponzio — NEOS IMMO", address: REPLY_SENDER },
          to: [{ address: message.to, name: "" }], replyTo: REPLY_SENDER,
          subject: message.subject, text: message.text, html: message.html,
          messageId: message.messageId, inReplyTo: message.inReplyTo, references: [message.inReplyTo],
          disableFileAccess: true, disableUrlAccess: true
        });
        if (result.accepted.some(value => value.toLowerCase() === message.to.toLowerCase()) && /^250\b/.test(result.response)) {
          return { status: "sent", messageId: message.messageId };
        }
        return { status: "unknown", messageId: null };
      } catch (error) {
        const e = error as { code?: string; responseCode?: number };
        const rejected = ["EAUTH", "EENVELOPE"].includes(e.code ?? "") || (Number(e.responseCode) >= 400 && Number(e.responseCode) < 600);
        return { status: rejected ? "rejected" : "unknown", messageId: null };
      }
    },
    close() { transport.close(); }
  };
}
