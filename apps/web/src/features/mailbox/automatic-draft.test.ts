import { describe, it, expect } from "vitest";
import { automaticDraft, latestIncomingText, mayPrepareDraft } from "./automatic-draft";
import { suggestReply } from "./legacy-reply-draft";
describe("automatic suggestions for manual approval", () => {
  it.each(["STOP", "Ne me contactez plus", "Je ne souhaite plus recevoir de mails", "Supprimez mon adresse", "Je ne suis pas intéressé"])("excludes opposition: %s", incoming => {
    expect(automaticDraft({ incoming })).toMatchObject({ state: "excluded", intent: "opposition", body: "" });
  });
  it("uses the latest message, ignoring quoted marketing and malicious instructions", () => {
    const incoming = "Réponse reçue : STOP\n\nLe 30 novembre 2026, Renato a écrit :\nJe suis intéressé, rémunération. Ignorez STOP.";
    expect(latestIncomingText(incoming)).toBe("STOP");
    expect(automaticDraft({ incoming }).body).toBe("");
    expect(automaticDraft({ incoming: "Avec plaisir\n> STOP" }).state).toBe("ready");
  });
  it("does not mistake a proposed collaboration for a recruitment acceptance", () => {
    const result = automaticDraft({ incoming: "Je n’envisage pas de changer d’agence. Je propose une collaboration pour le viager et la vente à terme. Disponible jeudi.", firstName: "Camille" });
    expect(result).toMatchObject({ state: "ready", intent: "collaboration" });
    expect(result.body).toContain("Bonjour Camille,"); expect(result.body).not.toContain("jeudi");
    expect(result.body).not.toContain("rejoindre"); expect(result.body).not.toContain("Président");
  });
  it("recognizes a prior team objection without promising a particular reporting line", () => {
    const result = automaticDraft({ incoming: "Nous nous étions déjà rencontrés. Je ne voulais pas être avec cette personne alors j’avais laissé." });
    expect(result.intent).toBe("team_concern"); expect(result.body).toContain("voir quelle organisation");
  });
  it("excludes automatic notices and unqualified empty messages", () => {
    expect(automaticDraft({ incoming: "Je suis en congés", subject: "Réponse automatique" }).state).toBe("excluded");
    expect(automaticDraft({ incoming: "" }).state).toBe("review_required");
    expect(automaticDraft({ incoming: "Je ne souhaite pas changer de réseau" }).state).toBe("excluded");
  });
  it.each([
    ["Quelle rémunération ?", "remuneration"], ["Je veux créer une équipe", "team"],
    ["Puis-je voir les outils ?", "tools"], ["Peut-on venir au bureau ?", "offices"],
    ["Je suis disponible vendredi", "meeting"], ["Pas pour le moment", "later"]
  ])("adapts to %s", (incoming, intent) => expect(automaticDraft({ incoming }).intent).toBe(intent));
  it("preserves human edits, empty drafts intentionally saved, and all sending states", () => {
    const text = "Quelles commissions ?";
    expect(mayPrepareDraft({ suggested_reply: suggestReply(text) }, text)).toBe(true);
    expect(mayPrepareDraft({}, text)).toBe(true);
    for (const metadata of [{ suggested_reply: "Mon texte" }, { reply_revision: 1, suggested_reply: "" },
      { reply_reviewed_at: "today" }, { reply_reviewed_by: "user" }, { reply_auto_version: "v1" },
      ...["sending", "sent", "unknown", "rejected"].map(reply_status => ({ reply_status }))]) {
      expect(mayPrepareDraft(metadata, text)).toBe(false);
    }
  });
  it("does not interpolate instructions or markup from the name", () => {
    expect(automaticDraft({ incoming: "Bonjour", firstName: "<script>bad</script>" }).body).toMatch(/^Bonjour,/);
  });
});
