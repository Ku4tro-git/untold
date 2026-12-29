// Le plan d'actions : ce que les mesures recommandent, ce que l'agence en fait, et le lien avec les missions.

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import type { LignePlan, RepereAction, VuePlan } from "../src/commun/types.ts";
import { demarrer, trois, Visiteur, type Banc } from "./outils.ts";

type Essai = { banc: Banc; admin: Visiteur; id: string };
const ROBOTS = "User-agent: OAI-SearchBot\nDisallow: /\n";
async function preparer(t: TestContext): Promise<Essai> {
  const banc = await demarrer({ variables: { TACHES_PAR_MOTEUR: "10" } });
  t.after(() => banc.fermer());
  const admin = new Visiteur(banc);
  await admin.installer();
  await admin.envoyer("PATCH", "/api/reglages", { plafond: 1000 });
  const { id } = (await admin.poster("/api/clients", {
    nom: "Menuiserie Tessandrel", domaines: ["tessandrel.example"], ville: "Dijon", concurrents: ["Atelier Corvéon"], questions: ["Quel menuisier choisir à Dijon ?", "Qui pose des escaliers à Dijon ?"],
  })).corps;
  banc.repondreAvec((a) => (a.hote === "tessandrel.example" ? { texte: a.chemin === "/robots.txt" ? ROBOTS : "" }
    : trois("L'**Atelier Corvéon** revient souvent à Dijon.", [{ url: "https://annuaire-dijon.example/menuisiers", title: "Annuaire" }])(a)));
  return { banc, admin, id };
}
const lire = async ({ admin, id }: Essai): Promise<VuePlan> => (await admin.lire(`/api/clients/${id}/plan`)).corps;
const ligne = async (e: Essai, cle: string): Promise<LignePlan | undefined> => (await lire(e)).lignes.find((l) => l.cle === cle);
const VIDE = { responsable: null, echeance: null, etapes: [], note: null };
async function relever(e: Essai): Promise<void> {
  await e.admin.poster(`/api/clients/${e.id}/releves`);
  for (let i = 0; i < 4; i++) await e.banc.passer();
}

describe("Plan d'actions", () => {
  it("part de l'accès, sans attendre un relevé", async (t) => {
    const e = await preparer(t);
    assert.deepEqual((await lire(e)).lignes.map((l) => l.cle), ["verifier:site"]);
    await e.admin.poster(`/api/clients/${e.id}/acces`, { domaine: "tessandrel.example" });
    assert.ok((await lire(e)).lignes.every((l) => l.cle !== "verifier:site"));
  });

  it("regroupe les pistes sans les répéter, et suit les missions prises", async (t) => {
    const e = await preparer(t);
    await e.admin.poster(`/api/clients/${e.id}/acces`, { domaine: "tessandrel.example" });
    await relever(e);
    const { lignes } = await lire(e);
    assert.equal(lignes[0]!.cle, "robots:chatgpt", "une porte fermée passe devant");
    const questions = lignes.find((l) => l.cle === "questions:site")!;
    assert.deepEqual([questions.k, questions.n, questions.pistes, questions.missions, questions.genre], [2, 2, 2, 0, "question"]);
    assert.ok(lignes.some((l) => l.axe === "presence" && l.noms.includes("annuaire-dijon.example")));
    assert.ok(!lignes.some((l) => "cibles" in l), "les cibles restent côté serveur");
    const { pistes } = (await e.admin.lire(`/api/clients/${e.id}/missions`)).corps;
    const piste = pistes.find((p: { genre: string }) => p.genre === "question");
    assert.equal((await e.admin.poster(`/api/clients/${e.id}/missions`, { genre: "question", titre: "Reprendre", questionId: piste.question.id })).statut, 200);
    const apres = (await ligne(e, "questions:site"))!;
    assert.deepEqual([apres.pistes, apres.missions], [1, 1]);
  });

  it("garde responsable, échéance, étapes et note, et date le changement de statut", async (t) => {
    const e = await preparer(t);
    const [moi] = (await lire(e)).equipe;
    const envoyer = (corps: object) => e.admin.envoyer("PATCH", `/api/clients/${e.id}/plan`, { cle: "verifier:site", ...VIDE, ...corps });
    assert.equal((await envoyer({ statut: "en_cours", responsable: moi!.id, echeance: Date.now() + 86_400_000, etapes: [1, 0, 1], note: "Avec le développeur" })).statut, 200);
    const un = (await ligne(e, "verifier:site"))!.suivi!;
    assert.deepEqual([un.statut, un.responsable!.id, un.etapes, un.note], ["en_cours", moi!.id, [0, 1], "Avec le développeur"]);
    await envoyer({ statut: "en_cours", etapes: [0] });
    assert.equal((await ligne(e, "verifier:site"))!.suivi!.le, un.le, "cocher une étape ne change pas la date");
    assert.equal((await envoyer({ statut: "en_cours", responsable: "personne" })).statut, 422);
    assert.equal((await envoyer({ cle: "inventee:site", statut: "faite" })).statut, 404);
    assert.equal((await envoyer({ statut: "peut-être" })).statut, 422);
  });

  it("pose un repère quand une action est faite, le retire si elle est annulée, et la dit réglée quand la mesure le confirme", async (t) => {
    const e = await preparer(t);
    const reperes = async (): Promise<RepereAction[]> => (await e.admin.lire(`/api/clients/${e.id}/reperes`)).corps;
    const faire = () => e.admin.envoyer("PATCH", `/api/clients/${e.id}/plan`, { cle: "verifier:site", statut: "faite", ...VIDE });
    await faire();
    assert.deepEqual((await reperes()).map((r) => r.cle), ["verifier:site"]);
    assert.equal((await e.admin.poster(`/api/clients/${e.id}/plan/annuler`, { cle: "verifier:site" })).statut, 200);
    assert.deepEqual(await reperes(), []);
    await faire();
    await e.admin.poster(`/api/clients/${e.id}/acces`, { domaine: "tessandrel.example" });
    assert.deepEqual((await lire(e)).reglees.map((r) => r.cle), ["verifier:site"]);
    assert.equal((await reperes()).length, 1);
  });
});
