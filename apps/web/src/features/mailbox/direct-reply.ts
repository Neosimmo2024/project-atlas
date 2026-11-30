import { PREVIEW_EMAIL_LOGO_DATA_URI } from "@/features/recruitment-email-template/preview-logo";
import { NEOS_LOGO_URL, PERMANENT_RECRUITMENT_SIGNATURE_HTML } from "@/features/recruitment-email-template/model";

export const REPLY_TENANT_ID = "8e27b0ff-3f1a-41fa-8390-628c718723a2";
export const REPLY_SENDER = "renato.ponzio@neos-immo.com";
export const REPLY_SOURCE = "recruitment_candidate_reply";
export const REPLY_MAX_LENGTH = 10000;
export function canReply(context: { role: string; tenantId: string }) {
  return context.tenantId === REPLY_TENANT_ID && ["owner", "admin"].includes(context.role);
}
export function replySubject(subject: unknown) {
  return `Re: ${String(subject || "NEOS IMMO").replace(/^(\s*(?:re|rép|aw):\s*)+/i, "").replace(/[\r\n]/g, " ").slice(0, 200)}`;
}
export function validMessageId(value: unknown): value is string {
  return typeof value === "string" && /^<[^<>\s@]+@[^<>\s@]+>$/.test(value) && value.length <= 500;
}
export function escapeReplyHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
export function buildDirectReply(body: string, incoming: string) {
  const quote = incoming.slice(0, 10000);
  return {
    text: `${body.trim()}\n\nRenato Ponzio\nPrésident — Expert Immobilier\nNEOS IMMO — 0661558750\nhttps://neos-immo.com/\n\nMessage reçu :\n${quote.split("\n").map(line => `> ${line}`).join("\n")}`,
    html: `<!doctype html><html lang="fr"><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;color:#243332;padding:16px"><div style="white-space:pre-wrap;line-height:1.6">${escapeReplyHtml(body.trim())}</div><div style="margin-top:24px">${PERMANENT_RECRUITMENT_SIGNATURE_HTML}</div><details open style="margin-top:24px"><summary>Message reçu</summary><blockquote style="white-space:pre-wrap;border-left:2px solid #ddd;padding-left:12px">${escapeReplyHtml(quote)}</blockquote></details></body></html>`
  };
}
export function initialReplyDraft(metadata: Record<string, unknown>) {
  const value = typeof metadata.suggested_reply === "string" ? metadata.suggested_reply : "";
  // Old automatic suggestions already contained a text signature; the full signature is now appended once.
  return Number(metadata.reply_revision ?? 0) === 0 ? value.replace(/\nRenato Ponzio\nPrésident (?:de )?NEOS IMMO\s*$/, "") : value;
}
export const REPLY_STATUS_LABELS: Record<string, string> = {
  draft: "Brouillon", sending: "Envoi en cours ou à vérifier", sent: "Accepté par le serveur d’envoi",
  rejected: "Envoi refusé", unknown: "Résultat incertain — vérification nécessaire"
};

/** Only accepts HTML emitted by buildDirectReply (all message text is escaped).
 * No iframe or new CSP source is needed; preview links cannot navigate away. */
export function directReplyPreviewFragment(html: string) {
  return html.replace(/<!doctype html>/i, "").replace(/<html[^>]*>|<\/html>/gi, "")
    .replace(/<head>[\s\S]*?<\/head>/i, "")
    .replace(/<body[^>]*>/i, '<div style="font-family:Arial,sans-serif;color:#243332;padding:16px;background:white">')
    .replace(/<\/body>/i, "</div>").replace(/<a\b[^>]*>/gi, "<span>").replace(/<\/a>/gi, "</span>")
    .replaceAll(NEOS_LOGO_URL, PREVIEW_EMAIL_LOGO_DATA_URI);
}
