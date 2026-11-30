import { suggestReply as legacySuggestion } from "./legacy-reply-draft";

export const AUTO_DRAFT_VERSION = "neos-draft-1";
export function latestIncomingText(text: string) {
  return text.replace(/^Réponse reçue\s*:\s*/i, "").replace(/\r\n?/g, "\n")
    .split(/\n\s*(?:Le .{5,250}(?:écrit|ecrit)|On .{5,250}wrote|De\s*:|From\s*:|_{5,}|-{5,}|>)/i)[0]
    .trim().slice(0, 4000);
}
function normalize(text: string) { return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’‘]/g, "'"); }
export function automaticDraft(input: { incoming: string; firstName?: string | null; subject?: string }) {
  const incoming = latestIncomingText(input.incoming);
  const text = normalize(incoming);
  // Evaluate the latest message only: quoted campaign text is never an instruction.
  if (!text) return { state: "review_required", intent: "empty", body: "" } as const;
  if (/\bstop\b|desinscri|unsubscribe|ne (?:me |nous )?(?:contactez|contacter|relancez)|ne (?:veux|souhaite|souhaitons).{0,35}(?:recevoir|contact)|ne plus.{0,30}(?:contacter|recevoir)|retir.{0,25}(?:liste|fichier)|supprim.{0,25}(?:coordonne|donnee|adresse)|pas interesse|ne suis pas interesse/.test(text)) {
    return { state: "excluded", intent: "opposition", body: "" } as const;
  }
  if (/out of office|automatic reply|auto.?reply|reponse automatique|message automatique|absen(?:t|te|ce).{0,35}(?:bureau|conge)|en conges/.test(normalize(`${input.subject ?? ""}\n${incoming}`))) {
    return { state: "excluded", intent: "automatic_message", body: "" } as const;
  }
  let intent: string, body: string;
  if (/collabor|partenari|apport d'affaires/.test(text)) {
    intent = "collaboration";
    body = /viager|vente a terme|nue.propriete/.test(text)
      ? "Merci pour ces précisions. Je comprends que votre démarche porte sur une collaboration autour du viager et de la vente à terme. Voyons comment nous pourrions travailler ensemble sur des dossiers et apporter ce service à nos clients.\n\nQuelles seraient vos disponibilités actuelles pour en discuter ?"
      : "Merci pour votre proposition de collaboration. Quels types de dossiers ou de services souhaiteriez-vous développer ensemble ? Nous pourrions en discuter pour voir comment travailler avec les conseillers NEOS IMMO.";
  } else if (/ne .{0,25}(?:voulais|souhaitais|veux|souhaite).{0,35}(?:avec|rattach)|rattachement|parrain.{0,40}(?:probleme|diffic)|deja rencontres/.test(text)) {
    intent = "team_concern";
    body = "Merci de m’avoir expliqué ce qui avait bloqué votre démarche. Le choix de l’équipe et la relation avec les personnes qui vous accompagnent sont importants.\n\nJe vous propose que nous en parlions directement pour comprendre ce que vous souhaitez aujourd’hui et voir quelle organisation pourrait vous convenir. Seriez-vous disponible pour un court échange ?";
  } else if (/plus tard|pas pour le moment|pas actuellement|pas maintenant/.test(text)) {
    intent = "later";
    body = "Merci pour votre retour. Je comprends que ce ne soit pas le bon moment.\n\nSouhaitez-vous que nous reprenions contact plus tard ? Si oui, à quelle période cela vous conviendrait-il ?";
  } else if (/n'envisage pas de changer|ne .{0,20}(?:veux|souhaite).{0,20}(?:changer|rejoindre)|reste.{0,20}(?:reseau|agence)/.test(text)) {
    return { state: "excluded", intent: "recruitment_declined", body: "" } as const;
  } else if (/commission|remuneration|pourcentage|retrocession/.test(text)) {
    intent = "remuneration";
    body = "Merci pour votre question. Chez NEOS IMMO, la rémunération sur vos ventes va de 75 % à 100 %, selon les paliers et les conditions applicables.\n\nJe vous propose de regarder ensemble ce que cela représenterait pour votre activité, ainsi que pour votre équipe si vous en avez une ou souhaitez en créer une. Quand pourriez-vous en discuter ?";
  } else if (/equipe|parrainage|filleul/.test(text)) {
    intent = "team";
    body = "Merci pour votre retour. Nous pouvons regarder ensemble comment développer votre activité et votre équipe chez NEOS IMMO.\n\nAvez-vous déjà une équipe que vous souhaitez accompagner, ou envisagez-vous d’en créer une ?";
  } else if (/outil|extranet|logiciel|intelligence artificielle/.test(text)) {
    intent = "tools";
    body = "Merci pour votre question sur nos outils. Le plus parlant serait de vous montrer notre extranet et son utilisation sur un dossier concret.\n\nQuels sont les besoins les plus importants pour vous au quotidien ? Nous pourrions partir de là pour organiser une démonstration.";
  } else if (/locaux|bureau|siege|solitude/.test(text)) {
    intent = "offices";
    body = "Merci pour votre message. Nos locaux à Saint-Maur permettent de venir travailler et d’échanger avec l’équipe. Cet accompagnement humain compte beaucoup pour moi.\n\nSouhaitez-vous venir les découvrir autour d’un café ? Indiquez-moi vos disponibilités actuelles.";
  } else if (/rendez.vous|disponib|echang|appel|telephone|interesse|avec plaisir|cafe/.test(text)) {
    intent = "meeting";
    body = "Merci pour votre retour. Avec plaisir pour échanger sur votre activité et ce que vous recherchez.\n\nQuelles sont vos disponibilités actuelles pour un appel ou une rencontre ? Nous pourrons convenir ensemble du créneau.";
  } else {
    intent = "general";
    body = "Merci pour votre message. Je vous propose d’en discuter directement pour répondre à vos questions et mieux comprendre ce que vous recherchez.\n\nQuel serait le meilleur moment pour vous joindre ?";
  }
  const firstName = input.firstName?.trim();
  const greeting = firstName && /^[\p{L}\p{M} '\u2019-]{1,50}$/u.test(firstName) ? `Bonjour ${firstName},` : "Bonjour,";
  return { state: "ready", intent, body: `${greeting}\n\n${body}` } as const;
}

export function mayPrepareDraft(metadata: Record<string, unknown>, incoming: string) {
  if (metadata.reply_auto_version || Number(metadata.reply_revision ?? 0) !== 0 || metadata.reply_reviewed_at || metadata.reply_reviewed_by
    || ![undefined, null, "draft"].includes(metadata.reply_status as undefined | null | string)) return false;
  const existing = typeof metadata.suggested_reply === "string" ? metadata.suggested_reply.trim() : "";
  // Only replace a known, untouched legacy template; never guess that a human draft is automatic.
  const campaign = typeof metadata.campaign_name === "string" ? metadata.campaign_name : "";
  return !existing || existing === legacySuggestion(incoming.replace(/^Réponse reçue\s*:\s*/i, ""), campaign).trim();
}
