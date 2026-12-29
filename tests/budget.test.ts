// Dépense, file d'attente et base pleine : les situations où l'on pourrait payer pour rien.

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import type { Avancement, FicheClient, LigneClient, VueDepenses } from "../src/commun/types.ts";
import { CleLogicielle, demarrer, reponseGemini, reponseOpenai, trois, Visiteur, type Appel, type Banc } from "./outils.ts";

const TEXTE = "À Dijon, la **Menuiserie Tessandrel** réalise des escaliers sur mesure.";
type Essai = { banc: Banc; admin: Visiteur; id: string };
type Options = { questions?: number; moteurs?: string[]; repetitions?: number; plafond?: number; variables?: Record<string, string> };

const fiche = (nom: string, questions: number): object => ({
  nom, domaines: ["tessandrel.example"], ville: "Dijon", concurrents: [], questions: Array.from({ length: questions }, (_, i) => `Question numéro ${i + 1} : quel menuisier choisir à Dijon ?`),
});
async function preparer(t: TestContext, { questions = 2, moteurs, repetitions, plafond = 1000, variables }: Options = {}): Promise<Essai> {
  const banc = await demarrer(variables ? { variables } : {});
  t.after(() => banc.fermer());
  const admin = new Visiteur(banc);
  await admin.installer(new CleLogicielle());
  const { id } = (await admin.poster("/api/clients", fiche("Menuiserie Tessandrel", questions))).corps;
  if (moteurs || repetitions) assert.equal((await admin.envoyer("PATCH", `/api/clients/${id}`, { ...(moteurs && { moteurs }), ...(repetitions && { repetitions }) })).statut, 200);
  assert.equal((await admin.envoyer("PATCH", "/api/reglages", { plafond })).statut, 200);
  return { banc, admin, id };
}
const attendre = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function jusqua(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 250 && !(await condition()); i++) await attendre(20);
}
/** Retient les réponses des moteurs jusqu'à l'appel de `ouvrir`. */
function barriere(): { porte: Promise<void>; ouvrir: () => void } {
  let ouvrir!: () => void;
  const porte = new Promise<void>((r) => { ouvrir = r; });
  return { porte, ouvrir };
}
async function relever({ banc, admin, id }: Essai, passages: number): Promise<VueDepenses> {
  await admin.poster(`/api/clients/${id}/releves`);
  for (let i = 0; i < passages; i++) {
    await banc.passer();
    await banc.db.prepare("UPDATE taches SET pas_avant = 0").run();
  }
  return (await admin.lire("/api/depenses")).corps;
}
const avancement = async ({ admin }: Essai, id: string): Promise<Avancement> => (await admin.lire(`/api/clients/${id}/avancement`)).corps;
const proche = (a: number, b: number, message?: string): void => assert.ok(Math.abs(a - b) < 1e-6, message ?? `${a} au lieu de ${b}`);

describe("Dépense réelle", () => {
  it("compte la consommation déclarée quand la réponse est vide", async (t) => {
    const e = await preparer(t, { questions: 20, moteurs: ["chatgpt"], repetitions: 10, plafond: 5 });
    // Trois recherches et 6 000 jetons de réflexion, puis rien : 0,51 $ facturés, bien plus que l'estimation.
    e.banc.repondreAvec(() => ({ json: {
      status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, usage: { input_tokens: 60_000, output_tokens: 6_000 },
      output: [1, 2, 3].map(() => ({ type: "web_search_call", action: { type: "search", queries: ["x"] } })),
    } }));
    const d = await relever(e, 30);
    proche(d.total, e.banc.appels.length * 0.51);
    // Le dépassement se limite aux appels déjà partis : trois au plus.
    assert.ok(d.total <= 5 + 3 * 0.51, `${d.total}`);
  });

  it("fait de même pour Gemini quand la réflexion épuise la longueur permise", async (t) => {
    const e = await preparer(t, { questions: 5, moteurs: ["gemini"], repetitions: 1 });
    e.banc.repondreAvec(() => ({ json: { candidates: [{ content: { role: "model" }, finishReason: "MAX_TOKENS" }], usageMetadata: { promptTokenCount: 20, thoughtsTokenCount: 8192 } } }));
    const d = await relever(e, 5);
    proche(d.total, e.banc.appels.length * (20 * 1.5 + 8192 * 7.5) / 1e6);
    assert.equal(e.banc.appels.length, 10, "chaque question est retentée une fois, pas davantage");
  });

  it("retient le montant réservé quand le fournisseur ne déclare aucun jeton", async (t) => {
    const e = await preparer(t, { questions: 20, moteurs: ["chatgpt"], repetitions: 10, plafond: 1 });
    e.banc.repondreAvec(() => { const { usage: _, ...json } = reponseOpenai(TEXTE) as Record<string, unknown>; return { json }; });
    const d = await relever(e, 10);
    assert.deepEqual([d.lignes[0]!.appels, Math.round(d.total * 1000)], [7, 952], "sept fois 0,136 $ sous un plafond de 1 $");
  });

  it("compte un appel facturé même si la question est supprimée entre-temps", async (t) => {
    const e = await preparer(t, { questions: 3, moteurs: ["chatgpt"], repetitions: 1 });
    const { porte, ouvrir } = barriere();
    e.banc.repondreAvec(async () => { await porte; return { json: { status: "incomplete", output: [], usage: { input_tokens: 60_000, output_tokens: 6_000 } } }; });
    await e.admin.poster(`/api/clients/${e.id}/releves`);
    const passage = e.banc.passer();
    await jusqua(() => e.banc.appels.length === 3);
    const { questions } = (await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient;
    for (const q of questions) await e.admin.envoyer("DELETE", `/api/clients/${e.id}/questions/${q.id}`);
    ouvrir();
    await passage;
    proche(((await e.admin.lire("/api/depenses")).corps as VueDepenses).total, 3 * 0.48);
  });

  it("refuse un tarif nul, qui désarmerait le plafond", async (t) => {
    const e = await preparer(t);
    const { moteurs } = (await e.admin.lire("/api/reglages")).corps;
    for (const champ of ["entree", "sortie"]) {
      assert.equal((await e.admin.envoyer("PATCH", "/api/reglages", { moteurs: { chatgpt: { ...moteurs.chatgpt, [champ]: 0 } } })).statut, 422, champ);
    }
  });

  it("repart d'une estimation neuve quand le modèle ou ses tarifs changent", async (t) => {
    const e = await preparer(t, { questions: 6, moteurs: ["chatgpt"], repetitions: 1 });
    e.banc.repondreAvec(() => ({ json: { ...(reponseOpenai(TEXTE) as object), usage: { input_tokens: 16_000, output_tokens: 1_200 } } }));
    const luna = { modele: "gpt-6-luna", entree: 0.1, sortie: 0.5, recherche: 10, offertes: 0, rechercheWeb: true, recherchesMax: 3 };
    await e.admin.envoyer("PATCH", "/api/reglages", { moteurs: { chatgpt: luna } });
    await relever(e, 3);
    const estimer = async (): Promise<number> => ((await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient).couts!.parReponse.chatgpt;
    proche(await estimer(), 0.0122, "moyenne constatée du petit modèle");
    await e.admin.envoyer("PATCH", "/api/reglages", { moteurs: { chatgpt: { ...luna, modele: "chat-latest", entree: 5, sortie: 30 } } });
    proche(await estimer(), 0.136);
  });
});

describe("File d'attente", () => {
  it("ne relance aucun appel payant après un arrêt", async (t) => {
    const e = await preparer(t);
    const { porte, ouvrir } = barriere();
    let arrete = false;
    const apres: Appel[] = [];
    e.banc.repondreAvec(async (appel) => {
      if (arrete) apres.push(appel);
      await porte;
      return { statut: 503, json: { error: { message: "overloaded" } } };
    });
    const { id: releve } = (await e.admin.poster(`/api/clients/${e.id}/releves`)).corps;
    const passage = e.banc.passer();
    await jusqua(() => e.banc.appels.length === 9);
    assert.equal((await e.admin.envoyer("DELETE", `/api/clients/${e.id}/releves/${releve}`)).statut, 200);
    arrete = true;
    ouvrir();
    await passage;
    for (let i = 1; i < 6; i++) await e.banc.passer(Date.now() + i * 60_000);
    assert.equal(apres.length, 0);
    assert.equal((await e.banc.db.prepare("SELECT COUNT(*) AS n FROM taches WHERE statut <> 'echec'").first<{ n: number }>())!.n, 0);
  });

  it("ne laisse pas un client au plafond bloquer les autres", async (t) => {
    const e = await preparer(t);
    const autre = (await e.admin.poster("/api/clients", fiche("Cabinet Lormeval", 2))).corps.id as string;
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { plafond: 0.65 });
    const { porte, ouvrir } = barriere();
    let lent = true;
    const bon = trois(TEXTE);
    // ChatGPT tarde, puis rend une réponse vide mais facturée, après l'arrêt du relevé par le plafond du client.
    e.banc.repondreAvec(async (appel) => {
      if (!lent || appel.hote !== "api.openai.com") return bon(appel);
      await porte;
      return { json: { status: "incomplete", output: [] } };
    });
    await e.admin.poster(`/api/clients/${e.id}/releves`);
    const premier = e.banc.passer();
    await jusqua(async () => (await e.banc.db.prepare("SELECT COUNT(*) AS n FROM reponses").first<{ n: number }>())!.n === 6);
    await e.banc.passer();
    assert.equal((await avancement(e, e.id)).releve!.motif, "plafond");
    ouvrir();
    await premier;
    lent = false;
    await e.admin.poster(`/api/clients/${autre}/releves`);
    for (let i = 1; i < 6; i++) await e.banc.passer(Date.now() + i * 60_000);
    const a = await avancement(e, autre);
    assert.deepEqual([a.releve!.statut, a.faites, a.attente], ["termine", 18, 0]);
  });

  it("n'arrête pas un moteur pour un seul refus passager, mais s'arrête s'il se répète", async (t) => {
    for (const [statut, json] of [[403, {}], [404, { error: { code: "model_not_found" } }], [402, { error: { message: "credit balance is too low" } }]] as const) {
      const e = await preparer(t, { questions: 3, moteurs: ["chatgpt"], repetitions: 2 });
      // Une surcharge d'abord, pour que la question refusée ait déjà un essai derrière elle.
      let refus = 1;
      let surcharge = 3;
      const bon = trois(TEXTE);
      e.banc.repondreAvec((appel) => (appel.chemin !== "/v1/responses" ? bon(appel)
        : surcharge-- > 0 ? { statut: 503, json: {} } : refus-- > 0 ? { statut, json } : bon(appel)));
      await relever(e, 7);
      const a = await avancement(e, e.id);
      assert.deepEqual([a.faites, a.echecs], [6, 0], `${statut}`);
      refus = 1000;
      const avant = e.banc.appels.length;
      await relever(e, 5);
      assert.equal((await avancement(e, e.id)).faites, 0);
      assert.ok(e.banc.appels.slice(avant).filter((x) => x.chemin === "/v1/responses").length <= 9, `${statut}`);
    }
  });

  it("ne réserve que pour les moteurs interrogés, même sous un petit plafond", async (t) => {
    const e = await preparer(t, { questions: 2, moteurs: ["gemini"], repetitions: 3 });
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { plafond: 0.2 });
    e.banc.repondreAvec(trois(TEXTE));
    await relever(e, 4);
    const a = await avancement(e, e.id);
    assert.deepEqual([a.releve!.statut, a.faites], ["termine", 6]);
  });
});

describe("Base de données", () => {
  it("ne redemande pas une réponse payée qu'elle n'a pas pu garder, et s'arrête si elle est pleine", async (t) => {
    const e = await preparer(t, { questions: 5 });
    e.banc.repondreAvec(trois(TEXTE));
    await e.banc.db.prepare("CREATE TRIGGER pleine BEFORE INSERT ON reponses BEGIN SELECT RAISE(ABORT, 'Exceeded maximum DB size'); END").run();
    const d = await relever(e, 6);
    assert.equal(e.banc.appels.length, 9, "seuls les appels du premier passage sont partis");
    assert.equal(d.lignes.reduce((n, l) => n + l.appels, 0), 9, "et tous sont comptés");
    const a = await avancement(e, e.id);
    assert.deepEqual([a.releve!.statut, a.releve!.motif, a.erreurs.map((x) => x.code)], ["interrompu", "base_pleine", ["perdue", "perdue", "perdue"]]);
  });

  it("refuse de lancer un relevé quand la place manque, et le dit", async (t) => {
    const e = await preparer(t, { variables: { TAILLE_BASE_MO: "0.05" } });
    assert.equal((await e.admin.poster(`/api/clients/${e.id}/releves`)).corps.code, "base_pleine");
    const { prochain } = (await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient;
    await e.banc.passer(prochain!);
    const a = await avancement(e, e.id);
    assert.deepEqual([a.releve!.prevues, a.releve!.motif], [0, "base_pleine"]);
    assert.equal(e.banc.appels.length, 0);
  });

  it("efface les textes anciens avant d'être pleine, sans toucher au dernier mois", async (t) => {
    const e = await preparer(t, { questions: 4, moteurs: ["gemini"], repetitions: 1, variables: { TAILLE_BASE_MO: "0.55" } });
    e.banc.repondreAvec(() => ({ json: reponseGemini("a ".repeat(15_000)) }));
    await relever(e, 3);
    await e.banc.db.prepare("UPDATE reponses SET cree_le = cree_le - 60 * 86400000 WHERE rowid % 2 = 0").run();
    const taille = async (): Promise<number> => (await e.banc.db.prepare("SELECT 1").all()).meta.size_after;
    const avant = await taille();
    assert.ok(avant > 0.44e6 && avant < 0.53e6, `${avant}`);
    const nuit = new Date();
    nuit.setUTCHours(2, 17, 0, 0);
    await e.banc.passer(nuit.getTime());
    assert.deepEqual(await e.banc.db.prepare("SELECT COUNT(*) AS n, COUNT(texte) AS textes FROM reponses").first(), { n: 4, textes: 2 });
    assert.ok((await taille()) < avant, "la place est rendue");
    assert.ok((await e.admin.lire("/api/journal")).corps.lignes.some((l: { action: string }) => l.action === "textes_effaces"));
  });
});

describe("Relevés empêchés", () => {
  it("montre à l'agence un relevé programmé que le plafond a empêché de partir", async (t) => {
    const e = await preparer(t, { plafond: 0 });
    const { prochain } = (await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient;
    await e.banc.passer(prochain!);
    const a = await avancement(e, e.id);
    assert.deepEqual([a.releve!.statut, a.releve!.motif, a.releve!.prevues], ["interrompu", "plafond", 0]);
    assert.equal(((await e.admin.lire("/api/clients")).corps as LigneClient[])[0]!.alerte, "plafond");
  });
});
