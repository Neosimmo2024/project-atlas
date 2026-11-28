import { taskPreview } from "@/features/tasks/display";

export function TaskDescription({ text }: { text: string | null }) {
  if (!text) return <p>Aucune description.</p>;
  const preview = taskPreview(text);
  const shortened = preview !== text.replace(/\s+/g, " ").trim();
  return <div className="stack">
    <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{preview}</p>
    {shortened ? <details><summary>Afficher le texte complet et l’historique</summary>
      <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: "1rem" }}>{text}</div>
    </details> : null}
  </div>;
}
