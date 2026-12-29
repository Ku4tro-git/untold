// Une réponse par question, classement automatique, choix des fournisseurs et des dates, comparaison, écart concurrentiel.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, type TestContext } from "node:test";
import { CONSIGNE, demander, familleDe, lireClassement } from "../src/commun/familles.ts";
import type { DateReleve, FicheClient, Pointage, VueEcart, VueRecherches, VueSources } from "../src/commun/types.ts";
import { CleLogicielle, demarrer, instructions, trois, Visiteur, type Appel, type Banc, type FauxMoteur } from "./outils.ts";

const JOUR = 86_400_000;
const [CLIENT, CORVEON, MIRBELLE] = ["Menuiserie Tessandrel", "Atelier Corvéon", "Escaliers Mirbelle"];
const [ESCALIER, FENETRE, PRIX] = ["Quel menuisier choisir à Dijon pour un escalier ?", "Qui peut remplacer une fenêtre à Dijon ?", "Combien coûte un parquet posé à Dijon ?"];
type Essai = { banc: Banc; admin: Visiteur; id: string };

async function preparer(t: TestContext, commeEnLigne = false): Promise<Essai> {
  const banc = await demarrer({ commeEnLigne, variables: { TACHES_PAR_MOTEUR: "10" } });
  t.after(() => banc.fermer());
  const admin = new Visiteur(banc);
  await admin.installer(new CleLogicielle());
  await admin.envoyer("PATCH", "/api/reglages", { plafond: 1000 });
  const { id } = (await admin.poster("/api/clients", { nom: CLIENT, domaines: ["tessandrel.example"], ville: "Dijon", concurrents: [CORVEON, MIRBELLE], questions: [ESCALIER, FENETRE, PRIX] })).corps;
  return { banc, admin, id };
}
const lire = async <T>({ admin, id }: Essai, vue: string): Promise<T> => {
  const { statut, corps } = await admin.lire(`/api/clients/${id}${vue && "/"}${vue}`);
  assert.equal(statut, 200, `${vue} : ${JSON.stringify(corps)}`);
  return corps as T;
};
/** Un relevé, puis tout l'historique recule d'une semaine quand un autre va suivre. */
async function relever({ banc, admin, id }: Essai, recul = false): Promise<void> {
  if (recul) {
    await banc.db.batch([
      banc.db.prepare("UPDATE releves SET cree_le = cree_le - ?1, termine_le = termine_le - ?1").bind(7 * JOUR),
      banc.db.prepare("UPDATE reponses SET cree_le = cree_le - ?1").bind(7 * JOUR),
    ]);
  }
  assert.equal((await admin.poster(`/api/clients/${id}/releves`)).statut, 200);
  for (let i = 0; i < 5; i++) await banc.passer();
}
const texteDe = ({ corps }: Appel): string => JSON.stringify(corps);
const classement = (appel: Appel): boolean => texteDe(appel).includes(CONSIGNE);

/** Escalier : le client et Corvéon. Fenêtre : Corvéon chez tous, Mirbelle chez ChatGPT seul. Parquet : personne. */
const selon = (client = true): FauxMoteur => (appel) => {
  const q = texteDe(appel);
  const texte = q.includes("escalier") ? `${client ? `La **${CLIENT}**, puis ` : ""}**${CORVEON}**.`
    : q.includes("fenêtre") ? `Voyez **${CORVEON}**${appel.hote === "api.openai.com" ? ` et **${MIRBELLE}**` : ""}.` : "Comptez de 40 à 90 euros par mètre carré.";
  return trois(texte)(appel);
};

describe("Nombre de réponses par question", () => {
  it("demande une seule réponse à chaque moteur sur un site neuf", async (t) => {
    const e = await preparer(t, true);
    e.banc.repondreAvec((a) => (classement(a) ? trois("1: Escaliers\n2: Fenêtres\n3: Parquets")(a) : selon()(a)));
    assert.equal((await lire<FicheClient>(e, "")).repetitions, 1);
    await relever(e);
    assert.equal(e.banc.appels.filter((a) => a.hote !== "api.pwnedpasswords.com" && !classement(a)).length, 9);
    assert.equal((await lire<Pointage>(e, "pointage")).total.n, 9);
  });

  it("ramène à une réponse les sites restés à trois, et laisse les autres réglages", async (t) => {
    const e = await preparer(t);
    await e.banc.db.prepare("UPDATE clients SET repetitions = 3").run();
    const autre = (await e.admin.poster("/api/clients", { nom: "Autre Client", domaines: [], ville: null, concurrents: [], questions: [ESCALIER] })).corps.id;
    await e.banc.db.prepare("UPDATE clients SET repetitions = 5 WHERE id = ?1").bind(autre).run();
    const migration = instructions(readFileSync(new URL("../migrations/0007_classement.sql", import.meta.url), "utf8"));
    await e.banc.db.prepare(migration.find((m) => m.includes("repetitions"))!).run();
    const { results } = await e.banc.db.prepare("SELECT repetitions FROM clients ORDER BY repetitions").all<{ repetitions: number }>();
    assert.deepEqual(results.map((r) => r.repetitions), [1, 5]);
  });
});

describe("Familles de questions", () => {
  it("lit une réponse numérotée, malgré la mise en forme, et reprend l'écriture déjà connue", () => {
    assert.deepEqual(lireClassement("Voici :\n1: **Prix et devis**\n2) escaliers.\n- 3. \"Fenêtres\"\n9: Hors liste", 4, ["Escaliers"]), ["Prix et devis", "Escaliers", "Fenêtres", null]);
  });
  it("refuse ce qui n'est pas un classement", () => {
    assert.equal(lireClassement("Je recommande plusieurs menuisiers à Dijon.", 3, []), null);
    assert.equal(lireClassement("1: Prix", 3, []), null, "deux questions sur trois manquent");
    assert.equal(lireClassement(Array.from({ length: 20 }, (_, i) => `${i + 1}: Famille ${i}`).join("\n"), 20, []), null, "une famille par question");
  });
  it("donne les questions comme des données, une par ligne", () => {
    const message = demander(["Première\nquestion ?", "Seconde ?"], ["Avis"]);
    assert.ok(message.startsWith(CONSIGNE) && message.includes("1. Première question ?\n2. Seconde ?") && message.includes("Avis"));
  });
  it("range sans moteur d'après les mots de la question", () => {
    const cas: Array<[string, string]> = [
      ["Combien coûte une porte d'entrée ?", "Prix et devis"], ["Quelles entreprises ont les meilleurs avis à Dijon ?", "Avis"], ["Quels critères regarder avant de choisir un menuisier ?", "Conseils pour choisir"],
      ["Qui me conseilles-tu pour un escalier ?", "Recommandations"], ["Combien de temps faut-il pour poser un parquet ?", "Conseils pour choisir"], ["Le chêne massif craint l'humidité", "Informations"],
    ];
    for (const [question, famille] of cas) assert.equal(familleDe(question), famille, question);
  });
});

describe("Classement automatique", () => {
  const themes = async (e: Essai): Promise<Array<string | null>> => (await lire<FicheClient>(e, "")).questions.sort((a, b) => a.texte.localeCompare(b.texte)).map((q) => q.theme);

  it("range toutes les questions en un appel sans recherche web, au modèle le moins cher, et compte la dépense", async (t) => {
    const e = await preparer(t, true);
    e.banc.repondreAvec(trois("1: Escaliers\n2: Fenêtres\n3: Prix et devis"));
    await e.banc.passer();
    const appels = e.banc.appels.filter(classement);
    assert.equal(appels.length, 1);
    assert.ok(!("tools" in appels[0]!.corps), "aucune recherche web");
    assert.ok(["gpt-6-luna", "claude-haiku-5-5"].includes(String(appels[0]!.corps.model)));
    assert.deepEqual(await themes(e), ["Prix et devis", "Escaliers", "Fenêtres"]);
    const { results } = await e.banc.db.prepare("SELECT profil, appels, cout_micro FROM depenses").all<{ profil: string; appels: number; cout_micro: number }>();
    assert.deepEqual(results.map((r) => [r.profil, r.appels, r.cout_micro > 0]), [["classement", 1, true]]);
    await e.banc.passer();
    assert.equal(e.banc.appels.filter(classement).length, 1, "un site rangé ne redemande rien");
  });

  it("ne range que les questions ajoutées depuis, et garde les catégories connues", async (t) => {
    const e = await preparer(t, true);
    e.banc.repondreAvec(trois("1: Escaliers\n2: Fenêtres\n3: Prix et devis"));
    await e.banc.passer();
    await e.admin.poster(`/api/clients/${e.id}/questions`, { textes: ["Zinc ou aluminium pour une fenêtre de toit ?"], theme: null });
    e.banc.repondreAvec(trois("1: fenêtres"));
    await e.banc.passer();
    assert.ok(!texteDe(e.banc.appels.filter(classement)[1]!).includes(ESCALIER));
    assert.deepEqual(await themes(e), ["Prix et devis", "Escaliers", "Fenêtres", "Fenêtres"]);
  });

  it("essaie un autre moteur après un échec, puis applique la règle de secours au troisième", async (t) => {
    const e = await preparer(t, true);
    e.banc.repondreAvec(() => ({ statut: 503, json: {} }));
    for (let i = 0; i < 3; i++) await e.banc.passer();
    assert.equal(new Set(e.banc.appels.filter(classement).map((a) => a.hote)).size, 3);
    assert.deepEqual(await themes(e), ["Prix et devis", "Recommandations", "Recommandations"]);
  });

  it("n'appelle personne quand le plafond est atteint, ni sans clé", async (t) => {
    const e = await preparer(t, true);
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { plafond: 0 });
    for (let i = 0; i < 3; i++) await e.banc.passer();
    assert.equal(e.banc.appels.filter(classement).length, 0);
    assert.ok((await themes(e)).every((theme) => theme !== null));
  });
});

describe("Tableaux de bord", () => {
  it("compte par catégorie les réponses qui nomment la marque, un concurrent, ou ne citent aucun site", async (t) => {
    const e = await preparer(t);
    await e.banc.db.batch([[ESCALIER, "Escaliers"], [FENETRE, "Fenêtres"]].map(([q, theme]) => e.banc.db.prepare("UPDATE questions SET theme = ?2 WHERE texte = ?1").bind(q!, theme!)));
    // Seules les réponses sur l'escalier citent un site. ChatGPT en consulte un partout : lu sans être cité, il ne compte pas.
    e.banc.repondreAvec((a) => (texteDe(a).includes("escalier") ? trois(`La **${CLIENT}**, puis **${CORVEON}**.`, [{ url: "https://annuaire.example/dijon", title: "Annuaire" }])(a) : selon()(a)));
    await relever(e);
    // Gemini répond sans recherche web : ses 3 réponses par catégorie ne peuvent rien citer.
    assert.deepEqual((await lire<Pointage>(e, "pointage")).categories, [
      { theme: "Escaliers", n: 9, client: 9, concurrents: 9, citables: 6, sansSource: 0 }, { theme: "Fenêtres", n: 9, client: 0, concurrents: 9, citables: 6, sansSource: 6 },
      { theme: "", n: 9, client: 0, concurrents: 0, citables: 6, sansSource: 6 },
    ]);
    assert.deepEqual((await lire<Pointage>(e, "pointage?moteur=gemini")).categories.map((c) => [c.n, c.citables, c.sansSource]), [[3, 0, 0], [3, 0, 0], [3, 0, 0]]);
  });

  it("accepte un, deux ou trois fournisseurs, et ramène les trois à tous", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(selon());
    await relever(e);
    const moteurs = async (choix: string): Promise<string[]> => Object.keys((await lire<Pointage>(e, `pointage?moteur=${choix}`)).parMoteur);
    assert.deepEqual(await moteurs("claude,chatgpt"), ["chatgpt", "claude"]);
    assert.deepEqual(await moteurs("gemini"), ["gemini"]);
    assert.deepEqual(await moteurs("gemini,claude,chatgpt"), ["chatgpt", "gemini", "claude"]);
    assert.equal((await lire<VueRecherches>(e, "recherches?moteur=chatgpt,claude")).n, 18);
    assert.equal((await lire<VueSources>(e, "sources?moteur=chatgpt,claude")).n, 18);
    for (const faux of ["", "perplexity", "chatgpt,", "tous,chatgpt"]) assert.equal((await e.admin.lire(`/api/clients/${e.id}/pointage?moteur=${faux}`)).statut, 422, faux);
    const { results } = await e.banc.db.prepare("SELECT cle FROM vues WHERE cle LIKE '%pointage%'").all();
    assert.equal(results.length, 3, "l'ordre des fournisseurs ne crée pas de vue de plus");
  });

  it("choisit un relevé, une suite de relevés, et ceux auxquels les comparer", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(selon(false));
    await relever(e);
    await relever(e, true);
    e.banc.repondreAvec(selon());
    await relever(e, true);
    await relever(e, true);
    const [r4, r3, r2, r1] = await lire<DateReleve[]>(e, "releves") as [DateReleve, DateReleve, DateReleve, DateReleve];
    assert.ok(r4.cree > r1.cree && r4.recues === 27);
    const vue = (filtres: string): Promise<Pointage> => lire<Pointage>(e, `pointage?${filtres}`);

    const seul = await vue(`periode=${r2.id}~${r2.id}`);
    assert.deepEqual([seul.releve?.id, seul.total.n, seul.total.nomme, seul.comparaison?.nomme.avant, seul.evolution.length, seul.enFace], [r2.id, 27, 0, [0, 27], 4, null]);
    const suite = await vue(`periode=${r2.id}~${r3.id}`);
    assert.deepEqual([suite.releve, suite.total.n, suite.total.nomme, suite.evolution.map((p) => p.releveId)], [null, 54, 9, [r2.id, r3.id]]);
    assert.deepEqual((await vue(`periode=${r3.id}~${r2.id}`)).total, suite.total, "du plus récent au plus ancien aussi");
    const recents = await vue(`periode=${r3.id}~${r4.id}`);
    assert.deepEqual([recents.total.nomme, recents.comparaison?.nomme], [18, { avant: [0, 54], apres: [18, 54] }], "sans choix, autant de relevés juste avant");
    assert.equal((await vue(`periode=${r1.id}~${r1.id}`)).comparaison, null, "rien avant le premier");

    const face = await vue(`periode=dernier&comparer=${r1.id}~${r1.id}`);
    const corveon = face.marques.find((m) => m.nom === CORVEON)!;
    assert.deepEqual([face.total.nomme, face.comparaison?.nomme.avant, face.enFace], [9, [0, 27], { du: r1.cree, au: r1.cree, n: 27, marques: { [corveon.id]: 18, [face.marques.find((m) => m.nom === MIRBELLE)!.id]: 3 } }]);
    assert.equal((await lire<VueSources>(e, `sources?periode=${r4.id}~${r4.id}&comparer=${r1.id}~${r2.id}`)).citablesAvant, 36);

    for (const faux of ["periode=x~y", `periode=${r1.id}~inconnu`, `comparer=${r1.id}`, "comparer=dernier", "periode=~"]) assert.equal((await e.admin.lire(`/api/clients/${e.id}/pointage?${faux}`)).statut, 422, faux);
    const autre = (await e.admin.poster("/api/clients", { nom: "Autre Client", domaines: [], ville: null, concurrents: [], questions: [ESCALIER] })).corps.id;
    assert.equal((await e.admin.lire(`/api/clients/${autre}/pointage?periode=${r1.id}~${r1.id}`)).statut, 422, "le relevé d'un autre site est inconnu ici");
  });

  it("liste les questions où seuls des concurrents sont nommés, avec les moteurs de chacun", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(selon());
    await relever(e);
    const v = await lire<VueEcart>(e, "ecart");
    const [corveon, mirbelle] = [CORVEON, MIRBELLE].map((nom) => v.concurrents.find((c) => c.nom === nom)!.id) as [string, string];
    assert.deepEqual([v.mesurees, v.lignes.map((l) => l.texte), v.lignes[0]!.nommes], [3, [FENETRE], { [corveon]: { chatgpt: 3, gemini: 3, claude: 3 }, [mirbelle]: { chatgpt: 3 } }]);
    // Une seule réponse qui nomme le client suffit à sortir la question de la liste.
    await e.banc.db.batch([
      e.banc.db.prepare("UPDATE reponses SET nomme = 1 WHERE id = (SELECT p.id FROM reponses p JOIN questions q ON q.id = p.question_id WHERE q.texte = ?1 AND p.moteur = 'claude' LIMIT 1)").bind(FENETRE),
      e.banc.db.prepare("UPDATE clients SET version_donnees = version_donnees + 1"),
    ]);
    assert.equal((await lire<VueEcart>(e, "ecart")).lignes.length, 0);
    assert.equal((await lire<VueEcart>(e, "ecart?moteur=chatgpt,gemini")).lignes.length, 1);
  });
});
