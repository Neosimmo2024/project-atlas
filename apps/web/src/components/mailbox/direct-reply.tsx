"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { directReplyPreviewFragment, REPLY_MAX_LENGTH, REPLY_STATUS_LABELS } from "@/features/mailbox/direct-reply";
import { formatAtlasDate } from "@/lib/date-time";
type Detail = { to: string; subject: string; sender: string; body: string; revision: number; status: string; blocked: boolean; sentAt: string | null; provider: string; verifyCampaign: boolean; campaignName: string | null };
type Preview = { html: string; to: string; subject: string; sender: string; hash: string };
export function DirectReply({ taskId, automaticState }: { taskId: string; automaticState?: string | null }) {
  const router = useRouter();
  const id = useId();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [body, setBody] = useState("");
  const [savedBody, setSavedBody] = useState("");
  const [opened, setOpened] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (body === savedBody) return;
    function leave(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [body, savedBody]);
  async function open() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/tasks/${taskId}/reply`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setDetail(result); setBody(result.body); setSavedBody(result.body); setOpened(true);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Impossible de charger la réponse."); }
    finally { lock.current = false; setBusy(false); }
  }
  async function act(action: "save" | "preview" | "send" | "check") {
    if (!detail || lock.current || uncertain || detail.status !== "draft" || (action === "send" && (!preview || !approved || detail.blocked))) return;
    lock.current = true; setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/tasks/${taskId}/reply`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, body, revision: detail.revision,
          ...(action === "send" ? { confirmation: "approve_exact_reply", previewHash: preview?.hash } : {}) }) });
      const result = await response.json();
      if (!response.ok) {
        if (["REPLY_LOCKED", "REPLY_RESULT_UNCERTAIN", "REPLY_UNAVAILABLE"].includes(result.code)) setUncertain(true);
        throw new Error(result.error);
      }
      if (action === "check") { setMessage("Connexion à la boîte NEOS IMMO vérifiée. Aucun message envoyé."); return; }
      if (action === "preview") { setPreview(result.preview); setApproved(false); return; }
      setDetail({ ...detail, status: result.status, revision: result.revision });
      setSavedBody(body); setPreview(null); setApproved(false);
      setMessage(action === "save" ? "Brouillon enregistré."
        : result.status === "sent" ? `Réponse acceptée par le serveur NEOS IMMO. La livraison n’est pas encore confirmée.${result.journalPending ? " Le message est conservé dans cette tâche ; l’ajout à la chronologie reste à vérifier." : " Réponse ajoutée à l’historique."}`
        : "L’envoi n’est pas confirmé. Ne renvoyez pas ce message avant vérification.");
      if (action === "send") router.refresh();
    } catch (error) {
      if (action === "send") { setPreview(null); setApproved(false); }
      if (!(error instanceof Error) || error instanceof TypeError || error instanceof SyntaxError) setUncertain(true);
      setMessage(error instanceof Error ? error.message : "Résultat inconnu. Rechargez la fiche avant toute nouvelle action.");
    } finally { lock.current = false; setBusy(false); }
  }
  const locked = busy || uncertain || detail?.status !== "draft";
  return <section className="card stack" id="repondre">
    <h2>Répondre par e-mail</h2>
    {automaticState === "ready" && <p>Un brouillon a été préparé automatiquement à partir du message reçu. Relisez-le et adaptez-le avant l’envoi. Aucun mail ne part sans votre validation.</p>}
    {automaticState === "preserved" && <p>Votre brouillon existant a été conservé.</p>}
    {automaticState === "excluded" && <p>Ce message a été exclu de la préparation automatique. Vérifiez la demande reçue avant toute réponse.</p>}
    {automaticState === "review_required" && <p>Ce message nécessite votre lecture : aucune réponse automatique n’a été proposée.</p>}
    {!opened ? <button className="button" onClick={() => void open()} disabled={busy}>{busy ? "Chargement…" : "Répondre depuis Atlas"}</button> : detail && <>
      <p><strong>De :</strong> {detail.sender}<br /><strong>À :</strong> {detail.to}<br /><strong>Objet :</strong> {detail.subject}</p>
      <p><strong>État :</strong> {REPLY_STATUS_LABELS[detail.status] ?? "État à vérifier"}{detail.sentAt ? ` — ${formatAtlasDate(detail.sentAt)}` : ""}</p>
      {detail.verifyCampaign && <p>Vérifiez que le message reçu correspond bien à la campagne « {detail.campaignName ?? "NEOS IMMO"} » avant d’envoyer.</p>}
      {detail.blocked && <p role="alert">Ce contact ou cette tâche ne permet pas d’envoyer de réponse. Le brouillon reste accessible.</p>}
      {detail.status === "draft" ? <>
        <label htmlFor={`${id}-body`}>Votre réponse</label>
        <textarea className="input" id={`${id}-body`} rows={10} maxLength={REPLY_MAX_LENGTH} value={body} disabled={locked}
          onChange={event => { setBody(event.target.value); setPreview(null); setApproved(false); }} />
        <p className="muted">Ta signature avec photo, logo et réseaux sociaux est ajoutée automatiquement. {body !== savedBody ? "Modifications non enregistrées." : ""}</p>
        <div className="actions">
          <button className="button subtle-button" disabled={locked} onClick={() => void act("check")}>Vérifier la connexion</button>
          <button className="button subtle-button" disabled={locked} onClick={() => void act("save")}>Enregistrer le brouillon</button>
          <button className="button" disabled={locked || !body.trim() || detail.blocked} onClick={() => void act("preview")}>Voir le mail avant envoi</button>
        </div>
        {preview && <div className="stack">
          <h3>Aperçu du mail</h3>
          <p>À : {preview.to}<br />Objet : {preview.subject}</p>
          <div aria-label="Aperçu de la réponse avec signature" style={{ maxHeight: 650, overflow: "auto", border: "1px solid #ddd" }} dangerouslySetInnerHTML={{ __html: directReplyPreviewFragment(preview.html) }} />
          <label><input type="checkbox" checked={approved} disabled={locked} onChange={event => setApproved(event.target.checked)} /> J’ai relu ce mail et je confirme son envoi à {preview.to}.</label>
          <button className="button" disabled={locked || !approved || detail.blocked} onClick={() => void act("send")}>{busy ? "Envoi en cours…" : "Envoyer cette réponse"}</button>
        </div>}
      </> : <>
        <p style={{ whiteSpace: "pre-wrap" }}>{body}</p>
        <p>{detail.status === "sent" ? "L’acceptation par le serveur confirme la prise en charge du mail, pas sa livraison." : "Un nouvel envoi est bloqué pour éviter un doublon. Vérifiez le résultat dans la messagerie avant toute intervention."}</p>
      </>}
    </>}
    {uncertain && <p role="alert">L’état a pu changer. Conservez votre texte et rechargez la fiche pour vérifier avant de continuer.</p>}
    <p role="status" aria-live="polite">{message}</p>
  </section>;
}
