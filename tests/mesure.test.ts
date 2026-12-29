// Ce que l'agence lit dans ses tableaux : comparaisons, périodes et relecture de l'historique.

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { comparer } from "../src/commun/statistiques.ts";
import type { Comparaison, FicheClient, LigneExport, Pointage, VueSources } from "../src/commun/types.ts";
import { CLASSEMENT_GEO, REPONSES_CLASSEES } from "../src/serveur/vues.ts";
import { CleLogicielle, demarrer, reponseClaude, reponseGemini, reponseOpenai, trois, Visiteur, type Banc } from "./outils.ts";

type Essai = { banc: Banc; admin: Visiteur; id: string };
async function preparer(t: TestContext, questions = 2, plus: object = {}): Promise<Essai> {
  const banc = await demarrer({ variables: { TACHES_PAR_MOTEUR: "10" } });
  t.after(() => banc.fermer());
  const admin = new Visiteur(banc);
  await admin.installer(new CleLogicielle());
  const { id } = (await admin.poster("/api/clients", {
    nom: "Menuiserie Tessandrel", domaines: ["tessandrel.example"], ville: "Dijon", concurrents: ["Atelier Corvéon"],
    questions: Array.from({ length: questions }, (_, i) => `Question numéro ${String(i + 1).padStart(2, "0")} : quel menuisier choisir à Dijon ?`), ...plus,
  })).corps;
  await admin.envoyer("PATCH", "/api/reglages", { plafond: 1000 });
  return { banc, admin, id };
}
async function relever({ banc, admin, id }: Essai, passages = 8): Promise<void> {
  assert.equal((await admin.poster(`/api/clients/${id}/releves`)).statut, 200);
  for (let i = 0; i < passages; i++) await banc.passer();
}
const lire = async ({ admin, id }: Essai): Promise<Pointage> => (await admin.lire(`/api/clients/${id}/pointage`)).corps;
const juger = ({ nomme }: Comparaison) => comparer(nomme.apres[0], nomme.apres[1], nomme.avant[0], nomme.avant[1])!;

describe("Comparaison entre deux relevés", () => {
  it("couvre toutes les questions même quand le plafond coupe le relevé, et compare à questions égales", async (t) => {
    const e = await preparer(t, 40);
    // Le client est nommé sur les dix premières questions, jamais ailleurs. Rien ne change d'un relevé à l'autre.
    e.banc.repondreAvec((appel) => trois(Number(/Question numéro (\d+)/.exec(JSON.stringify(appel.corps))![1]) <= 10 ? "La Menuiserie Tessandrel." : "Aucune adresse.")(appel));
    await relever(e, 14);
    const { total } = (await e.admin.lire("/api/depenses")).corps;
    // Coupé pendant la deuxième série de questions : certaines cases ont deux réponses, d'autres une seule.
    await e.admin.envoyer("PATCH", "/api/reglages", { plafond: total + 9.2 });
    await relever(e, 40);
    const p = await lire(e);
    assert.deepEqual([p.releve!.statut, p.releve!.recues, p.releve!.prevues], ["interrompu", p.total.n, 360]);
    assert.ok(p.total.n > 180 && p.total.n < 235, `${p.total.n}`);
    assert.equal(p.questions.filter((q) => Object.keys(q.cases).length === 3).length, 40, "les questions sont servies à tour de rôle");
    const { points, net } = juger(p.comparaison!);
    assert.deepEqual([p.comparaison!.partielle, points, net], [false, 0, false]);
    assert.deepEqual(p.mouvements, []);
    const { jeton } = (await e.admin.poster(`/api/clients/${e.id}/partages`, { jours: 1 })).corps;
    const rapport = (await new Visiteur(e.banc).poster("/api/rapport", { jeton, periode: "dernier" })).corps.pointage as Pointage;
    assert.deepEqual([rapport.releve!.recues, rapport.releve!.motif], [p.total.n, null], "le lecteur voit que le relevé est incomplet, pas pourquoi");
  });

  it("n'affiche pas la panne d'un moteur comme une hausse", async (t) => {
    const e = await preparer(t, 6);
    let panne = false;
    e.banc.repondreAvec(({ hote }) => {
      if (hote === "api.openai.com") return { json: reponseOpenai("La Menuiserie Tessandrel est citée.") };
      if (hote === "api.anthropic.com") return { json: reponseClaude("La Menuiserie Tessandrel est citée.") };
      return panne ? { statut: 400, json: { error: { message: "API key not valid." } } } : { json: reponseGemini("Aucune adresse précise.") };
    });
    await relever(e);
    panne = true;
    await relever(e);
    const p = await lire(e);
    assert.deepEqual([p.total.nomme, p.total.n], [36, 36]);
    assert.deepEqual(p.comparaison!.nomme, { avant: [36, 36], apres: [36, 36] });
  });

  it("garde à l'écran le dernier relevé réussi quand le suivant échoue en entier", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(trois("La Menuiserie Tessandrel."));
    await relever(e);
    e.banc.repondreAvec(() => ({ statut: 402, json: { error: { message: "credit balance is too low" } } }));
    await relever(e);
    assert.equal((await lire(e)).total.n, 18);
    assert.equal((await e.admin.lire("/api/clients")).corps[0].alerte, "echecs");
  });

  it("ne remplace pas un relevé complet par une seule réponse, même après quarante refus", async (t) => {
    const e = await preparer(t);
    const bon = trois("La Menuiserie Tessandrel.");
    e.banc.repondreAvec(bon);
    await relever(e);
    let reste = 1;
    e.banc.repondreAvec((appel) => (reste-- > 0 ? bon(appel) : { statut: 402, json: { error: { message: "credit balance is too low" } } }));
    await relever(e, 4);
    const nouveau = (await e.admin.lire(`/api/clients/${e.id}/avancement`)).corps;
    assert.deepEqual([nouveau.releve.statut, nouveau.faites], ["termine", 1]);
    for (let i = 0; i < 40; i++) {
      await e.banc.db.prepare("INSERT INTO releves (id, client_id, origine, statut, motif, prevues, cree_le, termine_le) VALUES (?1, ?2, 'planifie', 'interrompu', 'plafond', 0, ?3, ?3)").bind(`refus-${i}`, e.id, Date.now() + i).run();
    }
    await e.banc.db.prepare("UPDATE clients SET version_donnees = version_donnees + 1").run();
    const p = await lire(e);
    assert.deepEqual([p.total.n, p.releve!.recues, p.releves.length, p.evolution.length], [18, 18, 2, 1]);
    const [ligne] = (await e.admin.lire("/api/clients")).corps;
    assert.deepEqual([ligne.dernier.recues, ligne.alerte], [18, "plafond"]);
  });

  it("ne fait pas monter un taux quand des questions s'ajoutent en cours de période", async (t) => {
    const e = await preparer(t, 5);
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { moteurs: ["gemini"] });
    // Le client est nommé sur toutes les nouvelles questions, jamais sur les anciennes. Aucune réponse ne change.
    e.banc.repondreAvec((appel) => trois(/Nouvelle/.test(JSON.stringify(appel.corps)) ? "La Menuiserie Tessandrel." : "Aucune adresse.")(appel));
    const dater = async (jours: number): Promise<void> => {
      await relever(e, 6);
      const { id } = (await e.banc.db.prepare("SELECT id FROM releves ORDER BY cree_le DESC LIMIT 1").first<{ id: string }>())!;
      await e.banc.db.batch([
        e.banc.db.prepare("UPDATE reponses SET cree_le = cree_le - ?2 WHERE releve_id = ?1").bind(id, jours * 86_400_000),
        e.banc.db.prepare("UPDATE releves SET cree_le = cree_le - ?2 WHERE id = ?1").bind(id, jours * 86_400_000),
      ]);
    };
    for (const jours of [55, 48, 41]) await dater(jours);
    await e.admin.poster(`/api/clients/${e.id}/questions`, { textes: Array.from({ length: 5 }, (_, i) => `Nouvelle question ${i} : quel menuisier à Dijon ?`), theme: null });
    for (const jours of [34, 27, 20, 13, 6]) await dater(jours);
    const p = (await e.admin.lire(`/api/clients/${e.id}/pointage?periode=30`)).corps as Pointage;
    assert.deepEqual([juger(p.comparaison!).points, juger(p.comparaison!).net], [0, false]);
  });

  it("ne compte jamais comme citation une adresse écrite sans recherche web", async (t) => {
    const e = await preparer(t);
    const adresse = "La Menuiserie Tessandrel : https://www.tessandrel.example/contact";
    let sources = true;
    e.banc.repondreAvec(({ hote }) => {
      if (hote.startsWith("generativelanguage")) return { json: reponseGemini(adresse) };
      const texte = sources ? "La Menuiserie Tessandrel." : "Aucune adresse.";
      const liens = sources ? [{ url: "https://www.tessandrel.example/", title: "T" }] : [];
      return { json: hote === "api.openai.com" ? reponseOpenai(texte, liens) : reponseClaude(texte, liens) };
    });
    await relever(e);
    const lireTout = async (): Promise<[number, number, number, number]> => {
      const p = await lire(e);
      const s = (await e.admin.lire(`/api/clients/${e.id}/sources`)).corps as VueSources;
      return [p.total.cite, p.total.citables, p.sources.find((x) => x.domaine === "tessandrel.example")?.citee ?? 0, s.sources.find((x) => x.domaine === "tessandrel.example")?.citee ?? 0];
    };
    assert.deepEqual(await lireTout(), [12, 12, 12, 12]);
    // La relecture après un changement de marque ne doit pas les faire entrer par une autre porte.
    await e.admin.poster(`/api/clients/${e.id}/marques`, { nom: "Maison Aubrelin", variantes: [], domaines: [], casse: false });
    for (let i = 0; i < 3; i++) await e.banc.passer();
    assert.deepEqual(await lireTout(), [12, 12, 12, 12]);
    sources = false;
    await relever(e);
    assert.deepEqual(await lireTout(), [0, 12, 0, 0]);
    const { questions } = (await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient;
    const { reponses } = (await e.admin.lire(`/api/clients/${e.id}/questions/${questions[0]!.id}`)).corps;
    assert.ok(reponses.filter((r: { moteur: string }) => r.moteur === "gemini").every((r: { recherche: boolean; cite: boolean }) => !r.recherche && !r.cite));
  });

  it("oublie une question supprimée au lieu d'annoncer un relevé incomplet", async (t) => {
    const e = await preparer(t);
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { moteurs: ["gemini"] });
    e.banc.repondreAvec(trois("La Menuiserie Tessandrel."));
    const { questions } = (await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient;
    await e.admin.poster(`/api/clients/${e.id}/releves`);
    await e.banc.db.prepare("UPDATE taches SET pas_avant = pas_avant + 60000 WHERE question_id = ?1").bind(questions[1]!.id).run();
    await e.banc.passer();
    assert.equal((await e.admin.envoyer("DELETE", `/api/clients/${e.id}/questions/${questions[1]!.id}`)).statut, 200);
    await e.banc.passer(Date.now() + 120_000);
    const p = await lire(e);
    assert.deepEqual([p.releve!.statut, p.releve!.recues, p.releve!.prevues], ["termine", 3, 3]);
    assert.equal((await e.admin.lire("/api/clients")).corps[0].alerte, null);
    await e.admin.envoyer("DELETE", `/api/clients/${e.id}/questions/${questions[0]!.id}`);
    assert.deepEqual(await e.banc.db.prepare("SELECT recues, prevues FROM releves").first(), { recues: 0, prevues: 0 });
  });

  it("n'attribue pas au nouveau relevé les réponses tardives de l'ancien", async (t) => {
    const e = await preparer(t);
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { moteurs: ["chatgpt"] });
    let ouvrir!: () => void;
    const porte = new Promise<void>((r) => { ouvrir = r; });
    let lent = true;
    e.banc.repondreAvec(async () => { if (lent) await porte; return { json: reponseOpenai("La Menuiserie Tessandrel.") }; });
    const { id: ancien } = (await e.admin.poster(`/api/clients/${e.id}/releves`)).corps;
    const passage = e.banc.passer();
    for (let i = 0; i < 250 && e.banc.appels.length < 6; i++) await new Promise((r) => setTimeout(r, 20));
    await e.admin.envoyer("DELETE", `/api/clients/${e.id}/releves/${ancien}`);
    await e.admin.poster(`/api/clients/${e.id}/releves`);
    lent = false;
    ouvrir();
    await passage;
    for (let i = 0; i < 3; i++) await e.banc.passer();
    const p = await lire(e);
    assert.deepEqual([p.total.n, p.questions.map((q) => q.cases.chatgpt!.n)], [6, [3, 3]]);
    assert.equal(((await e.admin.lire(`/api/clients/${e.id}/sources`)).corps as VueSources).n, 6);
    assert.equal((await e.admin.lire(`/api/clients/${e.id}/export`)).corps.lignes.length, 6);
  });

  it("ne signale un changement que s'il dépasse le hasard de trois réponses", async (t) => {
    const e = await preparer(t, 2);
    // Question 1 : de 3/3 à 0/3. Question 2 : de 1/3 à 2/3, ce que le hasard donne souvent.
    let relevé = 0;
    const vues = new Map<string, number>();
    e.banc.repondreAvec((appel) => {
      const cle = `${relevé} ${appel.hote} ${/numéro (\d+)/.exec(JSON.stringify(appel.corps))![1]}`;
      const rang = (vues.get(cle) ?? 0) + 1;
      vues.set(cle, rang);
      const nommer = cle.endsWith("01") ? relevé === 0 : rang <= relevé + 1;
      return trois(nommer ? "La Menuiserie Tessandrel." : "Aucune adresse.")(appel);
    });
    await relever(e);
    relevé = 1;
    await relever(e);
    const p = await lire(e);
    assert.deepEqual(p.mouvements.map((m) => `${m.moteur} ${m.avant.nomme} ${m.apres.nomme}`).sort(), ["chatgpt 3 0", "claude 3 0", "gemini 3 0"]);
  });
});

describe("Relecture de l'historique", () => {
  const TEXTE = "Citons la Menuiserie Tessandrel, puis Maison Aubrelin.";
  const compter = async (e: Essai): Promise<[number, boolean]> => [
    (await lire(e)).marques.find((m) => m.nom === "Maison Aubrelin")!.n, ((await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient).relecture,
  ];
  const suivre = (e: Essai) => e.admin.poster(`/api/clients/${e.id}/marques`, { nom: "Maison Aubrelin", variantes: [], domaines: [], casse: false });

  it("cherche aussi un concurrent ajouté pendant le relevé dans les réponses en cours d'arrivée", async (t) => {
    const e = await preparer(t);
    let fait = false;
    e.banc.repondreAvec(async (appel) => {
      if (!fait) { fait = true; await suivre(e); }
      return trois(TEXTE)(appel);
    });
    await relever(e, 10);
    assert.deepEqual(await compter(e), [18, false]);
  });

  it("laisse de côté une réponse impossible à relire, sans bloquer ses voisines ni tourner sans fin", async (t) => {
    const e = await preparer(t, 5);
    e.banc.repondreAvec(trois(TEXTE));
    await relever(e);
    await e.banc.db.prepare("CREATE TABLE lourdes AS SELECT id FROM reponses WHERE rowid % 9 = 0").run();
    const { n: lourdes } = (await e.banc.db.prepare("SELECT COUNT(*) AS n FROM lourdes").first<{ n: number }>())!;
    await e.banc.db.prepare("CREATE TRIGGER lourd BEFORE UPDATE OF mentions ON reponses WHEN OLD.id IN (SELECT id FROM lourdes) BEGIN SELECT RAISE(ABORT, 'trop long'); END").run();
    await suivre(e);
    for (let i = 0; i < 6; i++) await e.banc.passer();
    assert.deepEqual(await compter(e), [45 - lourdes, false]);
    // Un nouveau changement de marque leur redonne leur chance.
    await e.banc.db.prepare("DROP TRIGGER lourd").run();
    await e.admin.poster(`/api/clients/${e.id}/marques`, { nom: "Autre", variantes: [], domaines: [], casse: false });
    for (let i = 0; i < 4; i++) await e.banc.passer();
    assert.deepEqual(await compter(e), [45, false]);
  });

  it("reprend une relecture interrompue au lieu de l'annoncer finie", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(trois(TEXTE));
    await relever(e);
    await e.banc.db.prepare("CREATE TRIGGER panne BEFORE UPDATE OF mentions ON reponses BEGIN SELECT RAISE(ABORT, 'panne'); END").run();
    await suivre(e);
    await e.banc.passer();
    assert.deepEqual(await compter(e), [0, true]);
    await e.banc.db.prepare("DROP TRIGGER panne").run();
    for (let i = 0; i < 3; i++) await e.banc.passer();
    assert.deepEqual(await compter(e), [18, false]);
  });
});

describe("Beaucoup de réponses", () => {
  /** Recopie les réponses reçues jusqu'à en avoir `n`, plusieurs à la même milliseconde. */
  const multiplier = async ({ banc, id }: Essai, n: number): Promise<void> => {
    const { results } = await banc.db.prepare("SELECT * FROM reponses LIMIT 18").all<Record<string, unknown>>();
    const colonnes = Object.keys(results[0]!).filter((c) => c !== "id");
    for (let i = 0; i < n - 18; i += 900) {
      await banc.db.prepare(
        `WITH RECURSIVE k(i) AS (SELECT ?1 UNION ALL SELECT i + 1 FROM k WHERE i + 1 < ?2), base AS (SELECT *, row_number() OVER () - 1 AS rang_ FROM (SELECT * FROM reponses ORDER BY rowid LIMIT 18))
         INSERT INTO reponses (id, ${colonnes.join(", ")}) SELECT 'copie-' || CAST(k.i AS INTEGER), ${colonnes.map((c) => (c === "cree_le" ? "cree_le - CAST(k.i / 7 AS INTEGER)" : c)).join(", ")}
         FROM k JOIN base ON base.rang_ = CAST(k.i AS INTEGER) % 18`,
      ).bind(i, Math.min(n - 18, i + 900)).run();
    }
    await banc.db.prepare("UPDATE clients SET version_donnees = version_donnees + 1 WHERE id = ?1").bind(id).run();
  };

  it("exporte toutes les réponses une seule fois, page après page", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(trois("La Menuiserie Tessandrel."));
    await relever(e);
    await multiplier(e, 1250);
    const lignes: LigneExport[] = [];
    let [suite, pages] = ["", 0];
    do {
      const { statut, corps } = await e.admin.lire(`/api/clients/${e.id}/export?periode=30${suite && `&apres=${suite}`}`);
      assert.equal(statut, 200);
      lignes.push(...corps.lignes);
      [suite, pages] = [corps.suite ?? "", pages + 1];
    } while (suite && pages < 10);
    assert.deepEqual([lignes.length, pages], [1250, 4]);
    assert.ok(lignes.every((l, i) => i === 0 || l.date >= lignes[i - 1]!.date), "dans l'ordre des dates");
    for (const faux of ["0", "x-y", "1-", "1-a'b", "9".repeat(20) + "-a"]) assert.equal((await e.admin.lire(`/api/clients/${e.id}/export?apres=${encodeURIComponent(faux)}`)).statut, 422, faux);
  });

  it("classe les concurrents GEO sur les réponses récentes quand la période en compte trop, et le dit", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(trois("**Charpentes Dourlhac** puis la Menuiserie Tessandrel."));
    await relever(e);
    await multiplier(e, REPONSES_CLASSEES + 500);
    const { corps: p } = await e.admin.lire(`/api/clients/${e.id}/pointage?periode=365`);
    assert.deepEqual([p.total.n, p.geo.n], [REPONSES_CLASSEES + 500, REPONSES_CLASSEES]);
    assert.deepEqual(p.geo.marques.map((m: { nom: string; n: number; rang: number }) => [m.nom, m.n, m.rang]), [["Charpentes Dourlhac", REPONSES_CLASSEES, 1], ["Menuiserie Tessandrel", REPONSES_CLASSEES, 2]]);
  });

  it("lit les listes par leurs index : la base n'admet que cinq millions de lignes lues par jour", async (t) => {
    const { banc, id } = await preparer(t);
    const plan = async (sql: string, ...valeurs: unknown[]): Promise<string> =>
      (await banc.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...valeurs).all<{ detail: string }>()).results.map((l) => l.detail).join("\n");
    const classement = await plan(CLASSEMENT_GEO, id, 0, Date.now(), "tous", null, null);
    assert.match(classement, /SEARCH p USING INDEX reponses_par_client \(client_id=\? AND cree_le>\? AND cree_le<\?\)/);
    assert.match(classement, /SEARCH g USING INDEX \S+ \(client_id=\? AND cle=\?\)/);
    assert.match(await plan("SELECT question_id FROM reponses WHERE client_id = ?1 AND origine = 'application' AND cree_le >= ?2", id, 0), /reponses_de_l_application/);
  });
});

describe("Saisie d'une fiche", () => {
  it("refuse une page d'annuaire ou de réseau social comme site du client", async (t) => {
    const e = await preparer(t);
    for (const site of ["https://www.facebook.com/menuiserie.tessandrel", "www.pagesjaunes.fr/pros/01234567", "https://a.example/?id=3"]) {
      const { statut, corps } = await e.admin.poster(`/api/clients/${e.id}/marques`, { nom: "Autre", variantes: [], domaines: [site], casse: false });
      assert.equal(statut, 422, site);
      assert.match(corps.message, /sans page à la suite/);
    }
    assert.equal((await e.admin.poster(`/api/clients/${e.id}/marques`, { nom: "Autre", variantes: [], domaines: ["https://www.Autre.example/"], casse: false })).statut, 200);
  });

  it("n'accepte qu'un jour de la semaine pour un rythme hebdomadaire", async (t) => {
    const e = await preparer(t);
    const changer = (corps: object) => e.admin.envoyer("PATCH", `/api/clients/${e.id}`, corps);
    assert.equal((await changer({ frequence: "hebdomadaire", jour: 15 })).statut, 422);
    assert.ok((await changer({ frequence: "mensuel", jour: 15 })).corps.prochain > Date.now());
    const retour = await changer({ frequence: "hebdomadaire" });
    assert.equal(new Date(retour.corps.prochain).getUTCDay(), 1, "de retour au lundi");
  });
});
