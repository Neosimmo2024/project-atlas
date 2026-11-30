import { NextResponse } from "next/server";
const errors: Record<string, [number, string]> = {
  REPLY_FORBIDDEN: [403, "Vous n’avez pas accès à cette messagerie."],
  REPLY_NOT_FOUND: [404, "Message introuvable."],
  REPLY_INVALID: [400, "Le texte de la réponse est invalide ou trop long."],
  REPLY_INVALID_REFERENCE: [409, "Le fil de ce message n’est pas vérifié. Consultez votre messagerie."],
  REPLY_INVALID_RECIPIENT: [409, "Impossible de vérifier le destinataire de ce message."],
  REPLY_LOCKED: [409, "La réponse a changé ou un envoi a déjà été lancé. Rechargez la fiche avant de continuer."],
  REPLY_NOT_APPROVED: [409, "Affichez à nouveau l’aperçu et confirmez le message avant l’envoi."],
  REPLY_CONTACT_BLOCKED: [409, "L’envoi est bloqué par une opposition, une archive ou une tâche annulée."],
  REPLY_SEQUENCE_NOT_STOPPED: [409, "Une séquence automatique reste active ou ne peut pas être vérifiée. Contrôlez le suivi avant de répondre."],
  REPLY_UNCONFIGURED: [503, "La connexion à la boîte NEOS IMMO est indisponible. Votre brouillon peut être conservé."],
  REPLY_RESULT_UNCERTAIN: [409, "Le résultat de l’envoi n’a pas pu être enregistré. Ne renvoyez pas ce message ; vérifiez la boîte NEOS IMMO."]
};
export function replyFailure(error: unknown) {
  const code = error instanceof Error && error.message in errors ? error.message : "REPLY_UNAVAILABLE";
  const [status, message] = errors[code] ?? [503, "La messagerie est momentanément indisponible. Rechargez la fiche pour vérifier l’état avant de réessayer."];
  return NextResponse.json({ error: message, code }, { status, headers: { "Cache-Control": "no-store" } });
}
