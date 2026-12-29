// Le jeu, du relevé au trophée : manches, cases, trophées, missions et objectif. Tout se rejoue avec les réponses en base.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, type TestContext } from "node:test";
import { ABSENTE, MISSION, rejouer } from "../src/commun/jeu.ts";
import { MOTEURS, type MoteurId } from "../src/commun/moteurs.ts";
import type { FicheClient, LigneClient, Manche, Mission, Piste, PriseEnMain, Trophee, VueMissions, VueTerrain, VueTrophees } from "../src/commun/types.ts";
import { arbitrer, choisirArbitrage } from "../src/serveur/jeu.ts";
import { AMORCE, choisirManches } from "../src/serveur/manches.ts";
import { CleLogicielle, demarrer, instructions, trois, Visiteur, type Banc, type FauxMoteur } from "./outils.ts";

const JOUR = 86_400_000;
const CLIENT = "Menuiserie Tessandrel";
const [CORVEON, MIRBELLE] = ["Atelier Corvéon", "Escaliers Mirbelle"];
type Base = Banc["db"];
type Essai = { banc: Banc; admin: Visiteur; id: string; questions: string[]; marques: Record<string, string> };

async function preparer(t: TestContext, { questions = 2, concurrents = [CORVEON], domaines = ["tessandrel.example"] }: { questions?: number; concurrents?: string[]; domaines?: string[] } = {}): Promise<Essai> {
  const banc = await demarrer({ variables: { TACHES_PAR_MOTEUR: "10" } });
  t.after(() => banc.fermer());
  const admin = new Visiteur(banc);
  await admin.installer(new CleLogicielle(), "Camille Lisière");
  await admin.envoyer("PATCH", "/api/reglages", { plafond: 1000 });
  const { id } = (await admin.poster("/api/clients", {
    nom: CLIENT, domaines, ville: "Dijon", concurrents, questions: Array.from({ length: questions }, (_, i) => `Question ${i + 1} : quel menuisier à Dijon ?`),
  })).corps;
  const f = (await admin.lire(`/api/clients/${id}`)).corps as FicheClient;
  return { banc, admin, id, questions: f.questions.map((q) => q.id), marques: Object.fromEntries(f.marques.map((m) => [m.nom, m.id])) };
}
const executer = ({ banc }: Essai, ...sql: string[]): Promise<unknown> => banc.db.batch(sql.map((s) => banc.db.prepare(s)));

/** Lance un vrai relevé et laisse le temps de le lire, de trier les noms et d'arbitrer. */
async function relever({ banc, admin, id }: Essai, moteur: FauxMoteur): Promise<void> {
  banc.repondreAvec(moteur);
  assert.equal((await admin.poster(`/api/clients/${id}/releves`)).statut, 200);
  await passer(banc, 5);
}
async function passer(banc: Banc, fois = 4): Promise<void> {
  for (let i = 0; i < fois; i++) await banc.passer();
}
/** Le temps passe : tout ce qui est daté recule. */
const reculer = (e: Essai, jours = 7): Promise<unknown> => executer(e, ...[
  "releves SET cree_le = cree_le - D, termine_le = termine_le - D", "reponses SET cree_le = cree_le - D", "manches SET date = date - D",
  "missions SET cree_le = cree_le - D, fait_le = fait_le - D, clos_le = clos_le - D", "objectifs SET cree_le = cree_le - D",
].map((s) => `UPDATE ${s.replaceAll(" D", ` ${jours * JOUR}`)}`));

type Score = readonly [client: number, rival?: number, n?: number];
type Source = { u: string; d: string; c: boolean; m?: string };
let numero = 0;
/** Écrit en base un relevé fini, vieux de tant de jours. `score` donne, pour chaque case, les réponses qui nomment le client puis le premier concurrent. */
async function jouer(e: Essai, jours: number, score: (question: number, moteur: MoteurId) => Score | null, sources: Source[] = []): Promise<string> {
  const releve = `releve-${++numero}`;
  const date = Math.round(Date.now() - jours * JOUR);
  const lignes = e.questions.flatMap((question, q) => MOTEURS.flatMap((moteur, m) => {
    const [client, autre = 0, n = 3] = score(q, moteur) ?? [0, 0, 0];
    return Array.from({ length: n }, (_, i) => {
      const noms = [...(i < client ? [CLIENT] : []), ...(i < autre ? [CORVEON] : [])];
      const phrase = `${noms.join(" puis ") || "Personne"} à Dijon, réponse ${i}.`;
      return {
        id: `${releve}-${q}-${moteur}-${i}`, question, moteur, date: date + q * 100 + m * 10 + i, texte: phrase, extrait: i < client ? phrase : null, nomme: i < client ? 1 : 0,
        cite: sources.some((s) => s.c && s.m === e.marques[CLIENT]) ? 1 : 0, mentions: noms.map((nom, r) => ({ m: e.marques[nom], r: r + 1, o: 1, p: r * 30 })), sources: sources.map((s, k) => ({ n: k + 1, t: "Titre", m: null, ...s })),
      };
    });
  }));
  const j = (nom: string): string => `json_extract(value, '$.${nom}')`;
  await e.banc.db.batch([
    e.banc.db.prepare("INSERT INTO releves (id, client_id, origine, statut, prevues, recues, cree_le, termine_le) VALUES (?1, ?2, 'planifie', 'termine', ?3, ?3, ?4, ?4 + 60000)").bind(releve, e.id, lignes.length, date),
    e.banc.db.prepare(
      `INSERT INTO reponses (id, client_id, question_id, releve_id, moteur, texte, extrait, nomme, cite, mentions, sources, version_marques, cree_le)
       SELECT ${["id"].map(j)}, ?1, ${j("question")}, ?2, ${["moteur", "texte", "extrait", "nomme", "cite", "mentions", "sources"].map(j).join(", ")}, (SELECT version_marques FROM clients WHERE id = ?1), ${j("date")} FROM json_each(?3)`,
    ).bind(e.id, releve, JSON.stringify(lignes)),
  ]);
  return releve;
}
async function arbitrage(e: Essai): Promise<void> {
  await executer(e, "UPDATE clients SET a_arbitrer = 1, version_donnees = version_donnees + 1");
  for (let i = 0; i < 3 && (await compter(e, "SELECT COUNT(*) AS n FROM clients WHERE a_arbitrer = 1")) > 0; i++) await e.banc.passer();
  assert.equal(await compter(e, "SELECT COUNT(*) AS n FROM clients WHERE a_arbitrer = 1"), 0);
}
const lire = async <T>({ admin, id }: Essai, vue: string): Promise<T> => {
  const { statut, corps } = await admin.lire(`/api/clients/${id}/${vue}`);
  assert.equal(statut, 200, `${vue} : ${JSON.stringify(corps)}`);
  return corps as T;
};
const terrain = (e: Essai): Promise<VueTerrain> => lire(e, "terrain");
const gagnes = async (e: Essai): Promise<Record<string, Trophee>> => Object.fromEntries((await lire<VueTrophees>(e, "trophees")).gagnes.map((t) => [["devant", "theme"].includes(t.genre) ? `${t.genre} ${t.sujet}` : t.genre, t]));
const compter = async ({ banc }: Essai, sql: string): Promise<number> => (await banc.db.prepare(sql).first<{ n: number }>())!.n;
const tables = async ({ banc }: Essai): Promise<unknown[][]> => (await banc.db.batch(["manches", "trophees", "missions", "objectifs"].map((t) => banc.db.prepare(`SELECT * FROM ${t} ORDER BY 1`)))).map((l) => l.results);

const SCORES: Record<string, Score> = { t: [3, 0], a: [0, 3], d: [1, 3], l: [0, 0] };
/** Remplace l'histoire du site par une manche par semaine pour une seule case, les autres restant libres. La dernière lettre est la plus récente. */
async function derouler(e: Essai, passe: string): Promise<void> {
  await executer(e, "DELETE FROM releves", "DELETE FROM trophees");
  for (const [i, lettre] of [...passe].entries()) await jouer(e, (passe.length - 1 - i) * 7, (q, m) => (q > 0 || m !== "chatgpt" ? [0, 0] : lettre === ABSENTE ? null : SCORES[lettre]!));
  await arbitrage(e);
}

/** La base, comptée : lignes lues et instructions, et un geste à glisser avant un lot. */
function observer(db: Base, avantLot: (rang: number) => Promise<void> = async () => {}) {
  const releve = { lues: 0, instructions: 0, lots: 0 };
  type Lot = { results: unknown[]; meta: { rows_read: number } };
  type Vrai = ReturnType<Base["prepare"]>;
  const noter = (lot: unknown): Lot => { releve.lues += (lot as Lot).meta.rows_read; releve.instructions++; return lot as Lot; };
  const emballer = (vrai: Vrai) => ({
    vrai, bind: (...v: unknown[]) => emballer(vrai.bind(...v)), all: async () => noter(await vrai.all()), run: async () => noter(await vrai.run()), first: async () => noter(await vrai.all()).results[0] ?? null,
  });
  const db2 = {
    prepare: (sql: string) => emballer(db.prepare(sql)),
    batch: async (liste: Array<{ vrai: Vrai }>) => { await avantLot(releve.lots++); return (await db.batch(liste.map((l) => l.vrai))).map(noter); },
  };
  return { db: db2 as unknown as D1Database, releve };
}

describe("Les manches", () => {
  const nommer: FauxMoteur = trois(`La **${CLIENT}** d'abord.`);
  const taire: FauxMoteur = trois(`Voyez **${CORVEON}**.`);
  const resumer = ({ tenues, aDefendre, aConfirmer, adverses, prises, perdues }: Manche): number[] => [tenues, aDefendre, aConfirmer, adverses, prises, perdues];

  it("gardent tous les concurrents qui passent la moitié d'une case, pas seulement le premier", async (t) => {
    const e = await preparer(t, { questions: 1, concurrents: [CORVEON!, MIRBELLE!, "Maison Aubrelin"] });
    await relever(e, trois(`Voyez **${MIRBELLE}**, ou **${CORVEON}**.`));
    const [c] = (await terrain(e)).cases;
    assert.deepEqual([c!.rival!.id, c!.rivaux], [e.marques[CORVEON!], [e.marques[CORVEON!], e.marques[MIRBELLE!]]]);
    await e.admin.envoyer("DELETE", `/api/clients/${e.id}/marques/${e.marques[MIRBELLE!]}`);
    assert.deepEqual((await terrain(e)).cases[0]!.rivaux, [e.marques[CORVEON!]], "retiré de la fiche, il s'en va tout de suite");
  });

  it("donnent une case après deux relevés d'accord, et la reprennent après deux autres", async (t) => {
    const e = await preparer(t, { questions: 1 });
    const vide = await terrain(e);
    assert.deepEqual([vide.manches, vide.cases, vide.enAttente], [[], [], false]);
    const etats: number[][] = [];
    for (const moteur of [nommer, nommer, taire, taire]) {
      await reculer(e);
      await relever(e, moteur);
      const v = await terrain(e);
      assert.equal(v.enAttente, false);
      etats.push(resumer(v.manches.at(-1)!));
    }
    // Dans l'ordre : acquises, à défendre, à confirmer, adverses, prises, perdues.
    assert.deepEqual(etats, [[0, 0, 3, 0, 0, 0], [3, 0, 0, 0, 3, 0], [3, 3, 0, 0, 0, 0], [0, 0, 0, 3, 0, 3]]);
    const v = await terrain(e);
    assert.deepEqual([v.manches.length, v.cases.map((c) => c.passe), v.questions.length], [4, ["ttaa", "ttaa", "ttaa"], 1]);
    assert.deepEqual([v.cases[0]!.n, v.cases[0]!.nomme, v.cases[0]!.traits, v.cases[0]!.rival], [3, 0, "000", { id: e.marques[CORVEON], n: 3 }]);
    const [ligne] = (await e.admin.lire("/api/clients")).corps as LigneClient[];
    assert.deepEqual([ligne!.jeu!.manche, ligne!.jeu!.parMoteur.claude, ligne!.jeu!.missions], [v.manches.at(-1), { tenues: 0, aConfirmer: 0, cases: 1 }, { enCours: 0, aVerifier: 0 }]);
  });

  it("ne comptent qu'un relevé par jour : en payer un de plus ne confirme rien", async (t) => {
    const e = await preparer(t, { questions: 1 });
    await relever(e, nommer);
    await relever(e, nommer);
    const v = await terrain(e);
    assert.deepEqual([v.manches.length, resumer(v.manches[0]!)], [1, [0, 0, 3, 0, 0, 0]]);
    assert.equal(v.manches[0]!.releve, (await e.banc.db.prepare("SELECT id FROM releves ORDER BY cree_le LIMIT 1").first<{ id: string }>())!.id, "le premier des deux : le second ne rejoue pas la manche");
  });

  it("laissent de côté un relevé à moitié vide, et lisent un nombre de réponses borné", () => {
    const releves = (n: number, recues: number, pas = 7): Array<{ id: string; cree_le: number; recues: number; prevues: number }> => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, cree_le: 1e12 - i * pas * JOUR, recues, prevues: recues }));
    const ids = (...a: Parameters<typeof choisirManches>): string[] => choisirManches(...a).fenetres.map((f) => f.releve);
    const trous = releves(4, 100);
    trous[1]!.prevues = 201;
    assert.deepEqual(ids(trous), ["r3", "r2", "r0"]);
    assert.deepEqual(ids(releves(5, 100, 0.5)), ["r4", "r2", "r0"], "deux relevés à douze heures d'écart n'en font qu'un");
    // Du même jour : un essai sur trois questions laisse sa place au vrai relevé, un relevé rejoué pour quelques réponses de plus ne prend rien.
    const jour = (recues: number): Array<{ id: string; cree_le: number; recues: number; prevues: number }> => [{ id: "soir", cree_le: 1e12, recues, prevues: recues }, { id: "matin", cree_le: 1e12 - JOUR / 3, recues: 100, prevues: 100 }, { id: "veille", cree_le: 1e12 - 2 * JOUR, recues: 100, prevues: 100 }];
    assert.deepEqual([ids(jour(108)), ids(jour(300))], [["veille", "matin"], ["veille", "soir"]]);
    assert.deepEqual([ids(releves(30, 180)).length, choisirManches(releves(30, 180)).complet], [12 + AMORCE, false]);
    assert.deepEqual([ids(releves(30, 900)).length, choisirManches(releves(12 + AMORCE, 900)).complet], [12 + AMORCE, true], "cent questions posées trois fois à trois moteurs tiennent en entier");
    assert.deepEqual([ids(releves(30, 3000)).length, ids(releves(30, 90_000)).length, ids([]).length], [5, 2, 0]);
  });

  it("montrent douze manches sans faire croire que tout a été pris à la deuxième", async (t) => {
    const e = await preparer(t, { questions: 1 });
    for (let i = 0; i < 20; i++) await jouer(e, i * 7, () => [3, 0]);
    await arbitrage(e);
    const { manches, cases } = await terrain(e);
    assert.deepEqual([manches.map((m) => m.tenues), manches.map((m) => m.prises)], [Array(12).fill(3), Array(12).fill(0)]);
    assert.equal(cases[0]!.passe, `T${"t".repeat(11)}`);
    assert.equal(await compter(e, "SELECT COUNT(*) AS n FROM manches"), 12);
  });

  it("se relisent à l'écran comme sur le serveur, même quand la case était acquise avant la première manche montrée", async (t) => {
    const e = await preparer(t, { questions: 3 });
    // Une colonne par case, de la plus ancienne manche à la plus récente. Quatre d'amorce, puis douze montrées.
    const passes = ["tttltltltltltltl", "ttltltltltltltlt", "lltltltltltltltl", "tttt.........t.l", "ttll............", "tttt...........t", "llllllllllllllll", "tttttttttttttttt", "ltt.l.ltltlltttl"];
    for (let i = 0; i < 16; i++) await jouer(e, (15 - i) * 7, (q, m) => { const lettre = passes[q * 3 + MOTEURS.indexOf(m)]![i]!; return lettre === ABSENTE ? null : SCORES[lettre]!; });
    await arbitrage(e);
    const v = await terrain(e);
    assert.equal(v.manches.length, 12);
    v.manches.forEach((m, i) => {
      // Une question posée où un moteur ne s'est tu qu'une fois : la case garde sa position.
      const entendue = (question: string, moteur: string, j: number): boolean => passes[e.questions.indexOf(question) * 3 + MOTEURS.findIndex((m) => m === moteur)]![4 + j] !== ABSENTE;
      const presentes = v.cases.filter((c) => entendue(c.question, c.moteur, i) || (entendue(c.question, c.moteur, i - 1) && MOTEURS.some((m) => entendue(c.question, m, i))));
      assert.deepEqual([presentes.length, presentes.filter((c) => rejouer(c.passe)[i]).length], [m.cases, m.tenues], `manche ${i + 1}, relue depuis la dernière`);
    });
    assert.deepEqual(v.cases.map((c) => c.passe), ["Tltltltltltl", "Ltltltltltlt", "tltltltltltl", ".........T.l", "...........T", "llllllllllll", "Tttttttttttt", "L.ltltlltttl"], "la marque se pose sur la première lettre lue");
  });

  it("donnent la case au client à égalité, et lisent jusqu'à vingt concurrents", async (t) => {
    const e = await preparer(t, { questions: 1, concurrents: [CORVEON, ...Array.from({ length: 19 }, (_, i) => `Atelier numéro ${i + 1}`)] });
    await jouer(e, 0, (_, m) => (m === "chatgpt" ? [2, 2] : m === "gemini" ? [2, 3] : [1, 1]));
    await arbitrage(e);
    assert.deepEqual((await terrain(e)).cases.map((c) => c.passe), ["t", "d", "l"]);
  });

  it("ne prennent ni une question retirée, ni un moteur en panne, pour une perte", async (t) => {
    const e = await preparer(t);
    await jouer(e, 21, () => [3, 0]);
    await jouer(e, 14, () => [3, 0]);
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}/questions/${e.questions[1]}`, { active: false });
    await jouer(e, 7, (q, m) => (q === 1 || m === "claude" ? null : [3, 0]));
    await arbitrage(e);
    const v = await terrain(e);
    assert.deepEqual(v.manches.map((m) => [m.cases, m.tenues, m.prises, m.perdues]), [[6, 0, 0, 0], [6, 6, 6, 0], [3, 3, 0, 0]]);
    assert.deepEqual([v.questions.map((q) => q.id), v.cases.map((c) => [c.moteur, c.passe, c.n])], [[e.questions[0]], [["chatgpt", "ttt", 3], ["gemini", "ttt", 3], ["claude", "tt.", 0]]], "le moteur en panne garde sa case");
    await jouer(e, 0, (q) => (q === 1 ? null : [3, 0]));
    await arbitrage(e);
    const apres = await terrain(e);
    assert.deepEqual([apres.cases.find((c) => c.moteur === "claude")!.passe, apres.manches.at(-1)!.tenues, apres.manches.at(-1)!.prises], ["tt.t", 3, 0]);
    // Supprimée, la question quitte toute l'histoire.
    await e.admin.envoyer("DELETE", `/api/clients/${e.id}/questions/${e.questions[1]}`);
    await e.banc.passer();
    assert.deepEqual((await terrain(e)).manches.map((m) => [m.cases, m.perdues]), [[3, 0], [3, 0], [3, 0], [3, 0]]);
  });

  it("se refont en entier quand une écriture du nom s'ajoute, sans rien donner à la dernière", async (t) => {
    const e = await preparer(t, { questions: 1 });
    for (let i = 0; i < 3; i++) {
      await reculer(e);
      await relever(e, trois("Tessandrel Rénovation est la bonne adresse."));
    }
    assert.equal((await terrain(e)).manches.at(-1)!.tenues, 0);
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}/marques/${e.marques[CLIENT]}`, { nom: CLIENT, variantes: ["Tessandrel Rénovation"], domaines: ["tessandrel.example"], casse: false });
    assert.equal((await terrain(e)).enAttente, true);
    await passer(e.banc);
    const v = await terrain(e);
    assert.deepEqual([v.enAttente, v.manches.map((m) => m.tenues), v.manches.map((m) => m.prises)], [false, [0, 3, 3], [0, 3, 0]]);
    assert.deepEqual(v.trophees, [], "corriger la fiche ne fait rien gagner à la dernière manche");
  });

  it("ne comparent pas une manche relue avec une manche dont les textes sont effacés", async (t) => {
    const e = await preparer(t, { questions: 1 });
    const ids: string[] = [];
    for (const jours of [28, 21, 14, 7]) ids.push(await jouer(e, jours, () => [0, 0]));
    await executer(e, "UPDATE reponses SET texte = 'Tessandrel Rénovation est la bonne adresse.'", `UPDATE reponses SET texte = NULL, extrait = NULL, sources = '[]' WHERE releve_id IN ('${ids[0]}', '${ids[1]}')`);
    await arbitrage(e);
    assert.equal((await terrain(e)).manches.length, 4);
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}/marques/${e.marques[CLIENT]}`, { nom: CLIENT, variantes: ["Tessandrel Rénovation"], domaines: [], casse: false });
    await passer(e.banc);
    const v = await terrain(e);
    assert.deepEqual([v.manches.map((m) => m.releve), v.cases[0]!.passe], [ids.slice(2), "tt"], "lltt aurait passé pour un progrès");
  });

  it("gardent qui tenait chaque case quand un concurrent s'ajoute après l'effacement des textes", async (t) => {
    const e = await preparer(t);
    const ids: string[] = [];
    for (const jours of [60, 50, 40, 7]) ids.push(await jouer(e, jours, (q) => (q === 0 ? [3, 0] : [0, 3])));
    await executer(e, `UPDATE reponses SET texte = NULL, extrait = NULL, sources = '[]' WHERE releve_id <> '${ids[3]}'`);
    await arbitrage(e);
    const avant = await gagnes(e);
    await e.admin.poster(`/api/clients/${e.id}/marques`, { nom: MIRBELLE, variantes: [], domaines: [], casse: false });
    await passer(e.banc);
    const { manches, cases } = await terrain(e);
    assert.deepEqual([manches.map((m) => [m.releve, m.tenues, m.prises, m.perdues]), cases.filter((c) => c.question === e.questions[0]).map((c) => c.passe)], [[[ids[3], 3, 0, 0]], ["T", "T", "T"]], "le terrain ne se vide pas");
    assert.deepEqual(Object.keys(await gagnes(e)).sort(), Object.keys(avant).sort());
  });
});

describe("L'arbitrage", () => {
  it("donne les mêmes tables deux fois de suite, et ne revient pas sans raison", async (t) => {
    const e = await preparer(t, { concurrents: [CORVEON, MIRBELLE] });
    for (let i = 5; i > 0; i--) await jouer(e, i * 7, (q, m) => (q === 0 ? [3, 1] : m === "claude" ? [1, 3] : [0, 3]), [{ u: "https://annuaire.example/a", d: "annuaire.example", c: true }]);
    await arbitrage(e);
    for (const corps of [{ genre: "question", titre: "Reprendre B", questionId: e.questions[1] }, { genre: "site", titre: "Annuaire", domaine: "annuaire.example" }]) {
      const { corps: { id } } = await e.admin.poster(`/api/clients/${e.id}/missions`, corps);
      assert.equal((await e.admin.envoyer("PATCH", `/api/clients/${e.id}/missions/${id}`, { action: "faite" })).statut, 200);
    }
    await executer(e, `UPDATE missions SET fait_le = fait_le - ${10 * JOUR}`);
    assert.equal((await e.admin.poster(`/api/clients/${e.id}/objectif`, { cible: 5, echeance: Date.now() + 30 * JOUR })).statut, 200);
    await jouer(e, 0, () => [3, 0]);
    const db = e.banc.db as unknown as D1Database;
    await arbitrer(db, e.id);
    const avant = await tables(e);
    assert.ok(avant[0]!.length === 6 && avant[1]!.length > 3);
    assert.ok((avant[2] as Array<{ mesures: string }>).every((m) => (JSON.parse(m.mesures) as unknown[]).length === 2));
    await arbitrer(db, e.id);
    assert.deepEqual(await tables(e), avant);
    const etat = (): Promise<unknown> => e.banc.db.prepare("SELECT a_arbitrer, essais_arbitrage, version_donnees FROM clients").first();
    const repos = await etat();
    await passer(e.banc, 3);
    assert.deepEqual(await etat(), repos);
  });

  it("attend la fin d'un relevé, d'une relecture et du tri", async (t) => {
    const e = await preparer(t);
    await jouer(e, 7, () => [3, 0]);
    const db = e.banc.db as unknown as D1Database;
    for (const [occuper, liberer] of [
      ["UPDATE clients SET a_relire = 1", "UPDATE clients SET a_relire = 0"], ["UPDATE clients SET a_trier = 1", "UPDATE clients SET a_trier = 0"],
      [`INSERT INTO releves (id, client_id, origine, prevues, cree_le) VALUES ('en-route', '${e.id}', 'manuel', 9, 1)`, "DELETE FROM releves WHERE id = 'en-route'"],
    ] as const) {
      await executer(e, "UPDATE clients SET a_arbitrer = 1", occuper);
      assert.deepEqual(await choisirArbitrage(db), [], occuper);
      await arbitrer(db, e.id);
      assert.equal(await compter(e, "SELECT COUNT(*) AS n FROM manches"), 0, occuper);
      await executer(e, liberer);
    }
    assert.deepEqual(await choisirArbitrage(db), [e.id]);
  });

  it("n'oublie pas une demande arrivée pendant qu'il travaille, et n'écrit rien de ce qu'il a lu avant", async (t) => {
    const e = await preparer(t, { questions: 1 });
    await jouer(e, 7, () => [3, 0]);
    await executer(e, "UPDATE clients SET a_arbitrer = 1");
    // Le geste se glisse entre la dernière lecture et l'écriture.
    const { db, releve } = observer(e.banc.db, async (rang) => { if (rang === 2) assert.equal((await e.admin.envoyer("PATCH", `/api/clients/${e.id}/questions/${e.questions[0]}`, { theme: "Escaliers" })).statut, 200); });
    await arbitrer(db, e.id);
    assert.equal(releve.lots, 3);
    const etat = async (): Promise<number[]> => [await compter(e, "SELECT a_arbitrer AS n FROM clients"), await compter(e, "SELECT COUNT(*) AS n FROM manches"), await compter(e, "SELECT MIN(COUNT(*), 1) AS n FROM trophees")];
    assert.deepEqual(await etat(), [1, 0, 0]);
    await e.banc.passer();
    assert.deepEqual(await etat(), [0, 1, 1]);
  });

  it("renonce après trois échecs, garde l'ancien terrain, et réessaie à la donnée suivante ou la nuit", async (t) => {
    const e = await preparer(t);
    await jouer(e, 14, () => [3, 0]);
    await arbitrage(e);
    const essais = (): Promise<number> => compter(e, "SELECT essais_arbitrage AS n FROM clients");
    await executer(e, "CREATE TRIGGER panne BEFORE INSERT ON manches BEGIN SELECT RAISE(ABORT, 'panne'); END", "UPDATE clients SET a_arbitrer = 1");
    await passer(e.banc, 6);
    assert.equal(await essais(), 3);
    const v = await terrain(e);
    assert.deepEqual([v.enAttente, v.manches.length], [true, 1]);
    const nuit = new Date();
    nuit.setUTCHours(2, 17, 0, 0);
    await e.banc.passer(nuit.getTime());
    assert.equal(await essais(), 0);
    await passer(e.banc, 4);
    assert.equal(await essais(), 3);
    await executer(e, "DROP TRIGGER panne");
    await e.admin.envoyer("DELETE", `/api/clients/${e.id}/questions/${e.questions[1]}`);
    await e.banc.passer();
    assert.deepEqual([await essais(), (await terrain(e)).enAttente], [0, false]);
  });

  it("tient dans les limites de l'offre gratuite", async (t) => {
    const e = await preparer(t, { questions: 20, concurrents: [CORVEON, MIRBELLE] });
    for (let i = 0; i < 12; i++) await jouer(e, i * 7, (q) => [(q + i) % 4, q % 3]);
    const { db, releve } = observer(e.banc.db);
    await arbitrer(db, e.id);
    assert.ok(releve.lues < 5 * 12 * 180, `${releve.lues} lignes lues pour ${12 * 180} réponses`);
    assert.ok(releve.instructions < 30, `${releve.instructions} instructions, sur cinquante permises`);
    const plans = await Promise.all(["SELECT bilan FROM manches WHERE client_id = 'x' ORDER BY date", "SELECT * FROM trophees WHERE client_id = 'x'", "SELECT * FROM missions WHERE client_id = 'x'"]
      .map(async (sql) => (await e.banc.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all<{ detail: string }>()).results.map((l) => l.detail).join()));
    assert.ok(plans.every((plan) => /SEARCH .* USING INDEX/.test(plan)), plans.join("\n"));
  });

  it("remplit le terrain d'une installation 3.0.0 à la mise à jour", async (t) => {
    const e = await preparer(t);
    const vierge = await creerAutre(e);
    for (const jours of [14, 7]) await jouer(e, jours, () => [3, 0]);
    await executer(e, "DROP INDEX clients_a_arbitrer", "DROP INDEX reponses_par_releve", ...["missions", "trophees", "manches", "objectifs"].map((x) => `DROP TABLE ${x}`), ...["a_arbitrer", "essais_arbitrage", "jeu_client"].map((c) => `ALTER TABLE clients DROP COLUMN ${c}`));
    await executer(e, ...instructions(readFileSync(new URL("../migrations/0006_jeu.sql", import.meta.url), "utf8")));
    const { results } = await e.banc.db.prepare("SELECT id, a_arbitrer, jeu_client FROM clients ORDER BY cree_le").all();
    assert.deepEqual(results, [{ id: e.id, a_arbitrer: 1, jeu_client: 1 }, { id: vierge, a_arbitrer: 0, jeu_client: 1 }]);
    await e.banc.passer();
    const v = await terrain(e);
    assert.deepEqual([v.manches.map((m) => m.tenues), v.enAttente], [[0, 6], false]);
    assert.ok((await gagnes(e)).premier_mot!.gagne < Date.now() - 13 * JOUR, "un trophée porte la date où il a été gagné");
  });
});

const creerAutre = async ({ admin }: Essai, nom = "Cabinet Lormeval"): Promise<string> => (await admin.poster("/api/clients", { nom, domaines: ["lormeval.example"], ville: null, concurrents: [], questions: ["Quel cabinet choisir à Beaune ?"] })).corps.id;
async function inviter(e: Essai): Promise<Visiteur> {
  const helene = new Visiteur(e.banc);
  assert.equal((await helene.rejoindre(await e.admin.inviter("Hélène", "client", e.id))).statut, 200);
  return helene;
}

describe("Ce que voit un compte client", () => {
  it("le terrain et les trophées, sans rien des missions", async (t) => {
    const e = await preparer(t);
    for (const jours of [21, 14, 7]) await jouer(e, jours, (q) => (q === 0 ? [3, 0] : [0, 3]));
    await arbitrage(e);
    const { corps: { id } } = await e.admin.poster(`/api/clients/${e.id}/missions`, { genre: "question", titre: "Refaire la page que le client a ratée", questionId: e.questions[1] });
    const helene = await inviter(e);
    const v = await helene.lire(`/api/clients/${e.id}/terrain`);
    assert.deepEqual([v.statut, v.corps.manches.length, v.corps.missions], [200, 3, []]);
    assert.deepEqual((await terrain(e)).missions, [{ id, question: e.questions[1], statut: "en_cours" }]);
    assert.deepEqual([(await helene.lire(`/api/clients/${e.id}/trophees`)).corps.progres.mission, (await lire<VueTrophees>(e, "trophees")).progres.mission], [undefined, [0, 1]]);
    const [ligne] = (await helene.lire("/api/clients")).corps as LigneClient[];
    assert.deepEqual([ligne!.jeu!.manche.tenues, ligne!.jeu!.missions], [3, null]);
    await executer(e, "UPDATE missions SET statut = 'gagnee', clos_le = 1");
    await arbitrage(e);
    const siens = (await helene.lire(`/api/clients/${e.id}/trophees`)).corps as VueTrophees;
    assert.equal(siens.gagnes.find((x) => x.genre === "mission")!.sujet, null, "le titre d'une mission reste à l'agence");
    assert.equal((await gagnes(e)).mission!.sujet, "Refaire la page que le client a ratée");
    for (const [methode, suite] of [["GET", "missions"], ["POST", "missions"], ["PATCH", `missions/${id}`], ["DELETE", `missions/${id}`], ["POST", "objectif"], ["DELETE", "objectif"]] as const) {
      assert.equal((await helene.envoyer(methode, `/api/clients/${e.id}/${suite}`)).statut, 403, `${methode} ${suite}`);
    }
    assert.equal((await helene.lire("/api/prise-en-main")).statut, 403);
  });

  it("rien d'un autre projet, et rien du tout quand l'agence le garde pour elle", async (t) => {
    const e = await preparer(t);
    await jouer(e, 7, () => [3, 0]);
    await arbitrage(e);
    const autre = await creerAutre(e);
    const helene = await inviter(e);
    const fiche = async (): Promise<FicheClient> => (await e.admin.lire(`/api/clients/${e.id}`)).corps;
    for (const vue of ["terrain", "trophees"]) assert.equal((await helene.lire(`/api/clients/${autre}/${vue}`)).statut, 404, vue);
    assert.equal((await fiche()).jeuClient, true);
    assert.equal((await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { jeuClient: "non" })).statut, 422);
    assert.equal((await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { jeuClient: false })).statut, 200);
    // Changer autre chose dans la fiche ne rouvre pas le terrain.
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { ville: "Beaune" });
    assert.equal((await fiche()).jeuClient, false);
    for (const vue of ["terrain", "trophees"]) assert.deepEqual([(await helene.lire(`/api/clients/${e.id}/${vue}`)).statut, (await e.admin.lire(`/api/clients/${e.id}/${vue}`)).statut], [404, 200], vue);
    assert.equal(((await helene.lire("/api/clients")).corps as LigneClient[])[0]!.jeu, null);
    assert.ok(((await e.admin.lire("/api/clients")).corps as LigneClient[]).find((l) => l.id === e.id)!.jeu);
    for (const vue of ["terrain", "trophees", "missions"]) assert.equal((await e.admin.lire(`/api/clients/inconnu/${vue}`)).statut, 404, vue);
  });
});

describe("Les trophées", () => {
  const phrase = (texte: string, liens: Array<{ url: string; title: string }> = []): FauxMoteur => trois(texte, liens);

  it("gardent leur phrase quand les textes s'effacent, et ne se gagnent qu'une fois", async (t) => {
    const e = await preparer(t);
    const premier = await jouer(e, 14, (q) => (q === 0 ? [3, 0] : [0, 3]));
    const second = await jouer(e, 7, (q) => (q === 0 ? [3, 0] : [0, 3]));
    await arbitrage(e);
    const avant = await gagnes(e);
    assert.deepEqual(Object.keys(avant).sort(), ["carton_plein", "moitie", "premier_mot", "seul_en_scene", "trois_voix"]);
    const { preuve, gagne, releve, sujet } = avant.premier_mot!;
    assert.deepEqual([preuve, releve, sujet], [{ questionId: e.questions[0], question: "Question 1 : quel menuisier à Dijon ?", moteur: "chatgpt", extrait: `${CLIENT} à Dijon, réponse 0.`, cree: gagne }, premier, null]);
    assert.deepEqual([avant.carton_plein!.releve, avant.carton_plein!.preuve!.questionId, avant.moitie!.preuve], [second, e.questions[0], null]);
    assert.deepEqual((await terrain(e)).trophees.map((x) => x.genre).sort(), ["carton_plein", "moitie"], "le terrain ne montre que ceux de la dernière manche");
    await executer(e, "UPDATE reponses SET texte = NULL, extrait = NULL, sources = '[]'");
    await jouer(e, 0, () => [3, 0]);
    await arbitrage(e);
    const apres = await gagnes(e);
    for (const [cle, trophee] of Object.entries(avant)) assert.deepEqual(apres[cle], trophee, cle);
    // La question supprimée emporte ses réponses, pas le trophée.
    await e.admin.envoyer("DELETE", `/api/clients/${e.id}/questions/${e.questions[0]}`);
    await e.banc.passer();
    assert.deepEqual((await gagnes(e)).premier_mot, avant.premier_mot);
  });

  it("s'en vont quand leur preuve ne prouve plus rien, et se regagnent avec une vraie", async (t) => {
    const e = await preparer(t, { questions: 1 });
    const corriger = (variantes: string[]): Promise<unknown> => e.admin.envoyer("PATCH", `/api/clients/${e.id}/marques/${e.marques[CLIENT]}`, { nom: CLIENT, variantes, domaines: ["tessandrel.example"], casse: false });
    await corriger(["Tessandrel Motoculture"]);
    await reculer(e);
    await relever(e, phrase("Tessandrel Motoculture vend des tondeuses."));
    assert.deepEqual(Object.keys(await gagnes(e)).sort(), ["premier_mot", "seul_en_scene", "trois_voix"]);
    await corriger([]);
    await passer(e.banc);
    assert.deepEqual(await gagnes(e), {});
    await reculer(e);
    await relever(e, phrase(`La ${CLIENT} et la Maison Aubrelin.`));
    const { premier_mot, seul_en_scene } = await gagnes(e);
    assert.deepEqual([premier_mot!.preuve!.extrait, seul_en_scene!.preuve!.extrait], [`La ${CLIENT} et la Maison Aubrelin.`, `La ${CLIENT} et la Maison Aubrelin.`]);
    // Suivre l'autre marque de la phrase montre que le client n'y était pas seul.
    await e.admin.poster(`/api/clients/${e.id}/marques`, { nom: "Maison Aubrelin", variantes: [], domaines: [], casse: false });
    await passer(e.banc);
    assert.deepEqual(Object.keys(await gagnes(e)).sort(), ["premier_mot", "trois_voix"]);
  });

  it("saluent une première source même quand la réponse ne nomme personne", async (t) => {
    const e = await preparer(t, { questions: 1 });
    await relever(e, phrase("Voyez cette page.", [{ url: "https://www.tessandrel.example/devis", title: "Devis" }]));
    assert.deepEqual([Object.keys(await gagnes(e)), (await gagnes(e)).premiere_source!.preuve], [["premiere_source"], null]);
    await arbitrage(e);
    assert.deepEqual(Object.keys(await gagnes(e)), ["premiere_source"], "un trophée sans phrase ne se dément pas pour autant");
  });

  it("ne récompensent pas une manche isolée", async (t) => {
    const e = await preparer(t, { questions: 1 });
    const cas: Array<[passe: string, genre: string, gagne: boolean, pourquoi: string]> = [
      ["aatt", "renversement", true, "une case adverse, prise et confirmée"], ["lat.t", "renversement", true, "un moteur muet ne coupe pas la suite"], ["at", "renversement", false, "pas encore confirmée"],
      ["ttatt", "renversement", false, "la case n'avait jamais changé de main"], ["ttaatt", "renversement", true, "perdue, puis reprise"],
      [`tta${"t".repeat(15)}`, "renversement", false, "les deux premières manches ne sont plus relues : rien ne dit que la case n'était pas acquise"],
      ["tttt", "cinq_de_suite", false, "quatre"], ["ttt.tt", "cinq_de_suite", true, "cinq, et une panne au milieu"], ["tttlttt", "cinq_de_suite", false, "interrompue"],
    ];
    for (const [passe, genre, gagne, pourquoi] of cas) {
      await derouler(e, passe);
      assert.equal(genre in (await gagnes(e)), gagne, `${passe} : ${pourquoi}`);
    }
  });

  it("ne se gagnent ni en retirant un concurrent, ni en renommant ce qu'on tient déjà", async (t) => {
    const e = await preparer(t, { questions: 3 });
    const genres = async (): Promise<string[]> => Object.keys(await gagnes(e)).sort();
    for (const jours of [42, 35, 28, 21, 14]) await jouer(e, jours, (q) => (q === 0 ? [2, 3] : [3, 0]));
    for (const q of e.questions.slice(1)) await e.admin.envoyer("PATCH", `/api/clients/${e.id}/questions/${q}`, { theme: "Escaliers" });
    await arbitrage(e);
    const avant = await genres();
    assert.ok(avant.includes("theme Escaliers") && avant.includes(`devant ${CORVEON}`));
    for (const q of e.questions.slice(1)) await e.admin.envoyer("PATCH", `/api/clients/${e.id}/questions/${q}`, { theme: "Escaliers en bois" });
    assert.equal((await terrain(e)).enAttente, false, "ranger une question ne rejoue rien");
    await e.admin.envoyer("DELETE", `/api/clients/${e.id}/marques/${e.marques[CORVEON]}`);
    await passer(e.banc);
    assert.deepEqual((await terrain(e)).cases.map((c) => c.passe[0]), Array(9).fill("t"), "sans lui, toutes les cases sont au client");
    assert.deepEqual(await genres(), avant);
    // Remis sous le même nom, il a un autre identifiant. Le devancer encore n'est pas un nouveau trophée.
    await e.admin.poster(`/api/clients/${e.id}/marques`, { nom: CORVEON!.toLowerCase(), variantes: [], domaines: [], casse: false });
    await passer(e.banc);
    for (const jours of [7, 0]) await jouer(e, jours, () => [3, 0]);
    await arbitrage(e);
    assert.deepEqual((await genres()).filter((g) => /devant|theme/.test(g)), [`devant ${CORVEON}`, "theme Escaliers"]);
  });

  it("n'attendent rien d'une panne : un moteur muet ne fait pas gagner la moitié du terrain", async (t) => {
    const e = await preparer(t, { questions: 3 });
    // Claude ne nomme jamais la marque. Sans lui, quatre cases sur six seraient acquises, au lieu de quatre sur neuf.
    const score = (q: number, m: MoteurId): Score => (m === "claude" || q === 2 ? [0, 3] : [3, 0]);
    for (const jours of [21, 14]) await jouer(e, jours, score);
    await jouer(e, 7, (q, m) => (m === "claude" ? null : score(q, m)));
    await arbitrage(e);
    const { cases, tenues } = (await terrain(e)).manches.at(-1)!;
    assert.deepEqual([cases, tenues, "moitie" in (await gagnes(e))], [9, 4, false]);
  });

  it("demandent tous les moteurs et deux manches pour un carton plein", async (t) => {
    const e = await preparer(t, { questions: 1 });
    const plein = async (): Promise<boolean> => "carton_plein" in (await gagnes(e));
    await jouer(e, 28, () => [3, 0]);
    await jouer(e, 21, (_, m) => (m === "claude" ? null : [3, 0]));
    await arbitrage(e);
    assert.equal(await plein(), false, "Claude n'a rien dit à la deuxième");
    await jouer(e, 14, (_, m) => (m === "gemini" ? [2, 0] : [3, 0]));
    await arbitrage(e);
    assert.deepEqual([await plein(), (await lire<VueTrophees>(e, "trophees")).progres.carton_plein], [false, [2, 3]]);
    for (const jours of [7, 0]) await jouer(e, jours, () => [3, 0]);
    await arbitrage(e);
    assert.equal(await plein(), true);
  });

  it("ne donnent ni un concurrent que personne ne nomme, ni un thème rangé après coup", async (t) => {
    const e = await preparer(t, { questions: 3, concurrents: [CORVEON, MIRBELLE] });
    for (const jours of [21, 14]) await jouer(e, jours, (q) => [3, q === 0 ? 2 : 0]);
    await arbitrage(e);
    const genres = async (): Promise<string[]> => Object.keys(await gagnes(e)).filter((g) => /devant|theme/.test(g));
    assert.deepEqual(await genres(), [`devant ${CORVEON}`]);
    for (const q of e.questions.slice(0, 2)) await e.admin.envoyer("PATCH", `/api/clients/${e.id}/questions/${q}`, { theme: "Escaliers" });
    await passer(e.banc, 2);
    assert.deepEqual(await genres(), [`devant ${CORVEON}`], "ranger deux questions acquises ensemble ne fait rien gagner");
    assert.deepEqual((await lire<VueTrophees>(e, "trophees")).progres.theme, [6, 6]);
    await jouer(e, 7, () => [3, 1]);
    await arbitrage(e);
    assert.deepEqual((await genres()).sort(), [`devant ${CORVEON}`, "theme Escaliers"]);
    // Renommé, le concurrent se montre sous son nouveau nom et ne se dépasse pas une deuxième fois.
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}/marques/${e.marques[CORVEON]}`, { nom: "Corvéon et Fils", variantes: [CORVEON], domaines: [], casse: false });
    await passer(e.banc);
    await jouer(e, 0, () => [3, 1]);
    await arbitrage(e);
    assert.deepEqual((await genres()).sort(), ["devant Corvéon et Fils", "theme Escaliers"]);
  });

  it("comptent ce qu'il manque aux autres", async (t) => {
    const e = await preparer(t, { questions: 3 });
    e.banc.repondreAvec(({ chemin }) => (chemin === "/robots.txt" ? { texte: "User-agent: Claude-SearchBot\nDisallow: /", entetes: { "content-type": "text/plain" } } : { statut: 404, texte: "" }));
    assert.deepEqual((await lire<VueTrophees>(e, "trophees")).progres, {});
    await e.admin.poster(`/api/clients/${e.id}/acces`, { domaine: "tessandrel.example" });
    for (const jours of [14, 7]) await jouer(e, jours, (q, m) => (m === "claude" ? [0, 0] : q === 0 ? [3, 3] : [0, 2]));
    await arbitrage(e);
    const { progres, marques } = await lire<VueTrophees>(e, "trophees");
    assert.deepEqual(progres, { trois_voix: [2, 3], carton_plein: [2, 3], cinq_de_suite: [2, 5], moitie: [2, 5], portes_ouvertes: [2, 3] });
    assert.deepEqual(marques.map((m) => m.nom), [CLIENT]);
    e.banc.repondreAvec(() => ({ statut: 404, texte: "" }));
    await e.admin.poster(`/api/clients/${e.id}/acces`, { domaine: "tessandrel.example" });
    await e.banc.passer();
    const { portes_ouvertes } = await gagnes(e);
    assert.deepEqual([portes_ouvertes!.preuve, portes_ouvertes!.releve], [null, null]);
  });
});

describe("Les missions", () => {
  const ANNUAIRE = { u: "https://annuaire.example/dijon", d: "annuaire.example", c: true };
  const missions = async (e: Essai): Promise<Mission[]> => (await lire<VueMissions>(e, "missions")).missions;
  const prendre = (e: Essai, corps: object): Promise<{ statut: number; corps: { id: string; code: string; message: string } }> => e.admin.poster(`/api/clients/${e.id}/missions`, { titre: "Un travail à faire", note: null, ...corps });
  const agir = async (e: Essai, id: string, action: string, plus: object = {}): Promise<number> => (await e.admin.envoyer("PATCH", `/api/clients/${e.id}/missions/${id}`, { action, ...plus })).statut;
  const seule = async (e: Essai): Promise<Mission> => (await missions(e))[0]!;
  /** Un site avec deux manches, où le concurrent tient la deuxième question. */
  async function installer(t: TestContext, sources: Source[] = []): Promise<Essai> {
    const e = await preparer(t);
    for (const jours of [14, 7]) await jouer(e, jours, (q) => (q === 0 ? [3, 0] : [0, 3]), sources);
    await arbitrage(e);
    return e;
  }
  /** Une semaine passe, puis un relevé. */
  async function suivante(e: Essai, score: Parameters<typeof jouer>[2], sources: Source[] = []): Promise<string> {
    await reculer(e);
    const releve = await jouer(e, 0, score, sources);
    await arbitrage(e);
    return releve;
  }

  it("se prennent, se font et se gagnent après deux manches au-dessus du départ", async (t) => {
    const e = await installer(t);
    const { statut, corps: { id } } = await prendre(e, { genre: "question", titre: "Reprendre les fenêtres\u00A0?", note: "Avec Léa,\navant mars", questionId: e.questions[1] });
    assert.equal(statut, 200);
    const prise = await seule(e);
    assert.deepEqual([prise.titre, prise.note, prise.par, prise.statut, prise.question], ["Reprendre les fenêtres ?", "Avec Léa,\navant mars", "Camille", "en_cours", { id: e.questions[1], texte: "Question 2 : quel menuisier à Dijon ?" }]);
    const manche = (await terrain(e)).manches.at(-1)!;
    assert.deepEqual(prise.depart, { date: manche.date, releve: manche.releve, k: 0, n: 9, traits: "000000000", moteurs: { chatgpt: [0, 3], gemini: [0, 3], claude: [0, 3] }, cases: [0, 3], temoin: [9, 9] });
    // Tant que le travail n'est pas fait, rien ne se mesure.
    await suivante(e, (_, m) => (m === "chatgpt" ? [3, 0] : [0, 3]));
    assert.deepEqual([(await seule(e)).statut, (await seule(e)).mesures], ["en_cours", []]);
    assert.equal(await agir(e, id, "faite"), 200);
    assert.deepEqual([(await seule(e)).statut, (await seule(e)).mesures.length, (await terrain(e)).missions[0]!.statut], ["a_verifier", 0, "a_verifier"]);
    await suivante(e, (q, m) => (q === 0 || m !== "claude" ? [2, 0] : [0, 3]));
    const mesuree = await seule(e);
    assert.deepEqual([mesuree.statut, mesuree.mesures.map((m) => [m.k, m.n, m.cases, m.temoin])], ["a_verifier", [[4, 9, [2, 3], [6, 9]]]]);
    assert.deepEqual(mesuree.mesures[0]!.moteurs, { chatgpt: [2, 3], gemini: [2, 3], claude: [0, 3] });
    await arbitrage(e);
    assert.equal((await seule(e)).mesures.length, 1, "la même manche ne compte pas deux fois");
    const decisive = await suivante(e, (_, m) => (m !== "claude" ? [3, 0] : [0, 3]));
    const gagnee = await seule(e);
    assert.deepEqual([gagnee.statut, gagnee.mesures.length, gagnee.clos], ["gagnee", 2, (await terrain(e)).manches.at(-1)!.date]);
    const trophee = (await gagnes(e)).mission!;
    assert.deepEqual([trophee.sujet, trophee.releve, trophee.gagne], ["Reprendre les fenêtres ?", decisive, gagnee.clos]);
    for (const action of ["faite", "reprendre", "abandonner"]) assert.equal(await agir(e, id, action), 409, action);
  });

  it("ne se gagnent pas sur un écart que le hasard explique", async (t) => {
    const e = await installer(t);
    const partir = (_: number, m: MoteurId): Score => (m === "chatgpt" ? [2, 3] : m === "gemini" ? [1, 3] : [0, 3]);
    await suivante(e, (q, m) => (q === 0 ? [3, 0] : partir(q, m)));
    const { corps: { id } } = await prendre(e, { genre: "question", questionId: e.questions[1] });
    await agir(e, id, "faite");
    // De 3 sur 9 à 4 sur 9 : au-dessus du départ quatre fois de suite, et jamais assez pour y voir autre chose qu'un tirage.
    for (let i = 0; i < MISSION.essais; i++) await suivante(e, (q, m) => (q === 0 ? [3, 0] : m === "claude" ? [1, 3] : partir(q, m)));
    const m = await seule(e);
    assert.deepEqual([m.statut, m.depart.k, m.mesures.map((x) => x.k)], ["sans_effet", 3, [4, 4, 4, 4]]);
  });

  it("se gagnent aussi quand le progrès arrive tard", async (t) => {
    const e = await installer(t);
    const { corps: { id } } = await prendre(e, { genre: "question", questionId: e.questions[1] });
    await agir(e, id, "faite");
    for (const k of [1, 1, 3, 5]) await suivante(e, (q, m) => (q === 0 ? [3, 0] : [Math.max(0, Math.min(3, k - 3 * MOTEURS.indexOf(m))), 3]));
    const m = await seule(e);
    assert.deepEqual([m.statut, m.mesures.map((x) => x.k)], ["gagnee", [1, 1, 3, 5]], "8 sur 18 aux deux derniers relevés, contre 0 sur 9");
  });

  it("ne comparent que les moteurs entendus des deux côtés", async (t) => {
    const e = await installer(t);
    await suivante(e, (q, m) => (m === "claude" ? null : q === 0 ? [3, 0] : [0, 3]));
    const { corps: { id } } = await prendre(e, { genre: "question", questionId: e.questions[1] });
    await agir(e, id, "faite");
    // Claude était en panne au départ. L'entendre nommer la marque ne dit pas si le travail y est pour quelque chose.
    for (let i = 0; i < 2; i++) await suivante(e, (q, m) => (q === 0 || m === "claude" ? [3, 0] : [0, 3]));
    assert.deepEqual([(await seule(e)).statut, (await seule(e)).depart.n, (await seule(e)).mesures.map((x) => [x.k, x.n])], ["a_verifier", 6, [[3, 9], [3, 9]]]);
    for (let i = 0; i < 2; i++) await suivante(e, () => [3, 0]);
    assert.equal((await seule(e)).statut, "gagnee");
  });

  it("repartent d'une manche relisible quand le nom change après l'effacement du départ", async (t) => {
    const e = await preparer(t, { questions: 1 });
    const muet: FauxMoteur = trois("Tessandrel Rénovation est la bonne adresse.");
    await relever(e, muet);
    await prendre(e, { genre: "question", questionId: e.questions[0] });
    await agir(e, (await seule(e)).id, "faite");
    await executer(e, "UPDATE reponses SET texte = NULL, extrait = NULL, sources = '[]'");
    for (let i = 0; i < 2; i++) {
      await reculer(e);
      await relever(e, muet);
    }
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}/marques/${e.marques[CLIENT]}`, { nom: CLIENT, variantes: ["Tessandrel Rénovation"], domaines: [], casse: false });
    await passer(e.banc, 6);
    const m = await seule(e);
    assert.deepEqual([m.statut, m.depart.k, m.mesures.map((x) => x.k)], ["a_verifier", 9, [9]], "0 puis 9 serait passé pour un gain");
  });

  it("se closent sans effet à la quatrième mesure, et se reprennent avec un nouveau départ", async (t) => {
    const e = await installer(t);
    const { corps: { id } } = await prendre(e, { genre: "question", questionId: e.questions[1] });
    await agir(e, id, "faite");
    for (const mieux of [false, true, false, false]) {
      assert.equal((await seule(e)).statut, "a_verifier");
      await suivante(e, (q, m) => (q === 0 || (mieux && m === "claude") ? [3, 0] : [0, 3]));
    }
    const close = await seule(e);
    assert.deepEqual([close.statut, close.mesures.length, close.clos], ["sans_effet", 4, (await terrain(e)).manches.at(-1)!.date]);
    await suivante(e, () => [3, 0]);
    assert.deepEqual(await seule(e), { ...close, cree: (await seule(e)).cree, fait: (await seule(e)).fait, clos: (await seule(e)).clos }, "une mission close ne se mesure plus");
    await suivante(e, (q, m) => (q === 0 || m === "claude" ? [3, 0] : [0, 3]));
    assert.equal(await agir(e, id, "reprendre", { note: "Deuxième essai" }), 200);
    const reprise = await seule(e);
    assert.deepEqual([reprise.statut, reprise.depart.cases, reprise.mesures, reprise.fait, reprise.clos, reprise.note], ["en_cours", [1, 3], [], null, null, "Deuxième essai"]);
  });

  it("refusent un geste qui ne suit pas l'autre, et disparaissent avec leur question", async (t) => {
    const e = await installer(t);
    const { corps: { id } } = await prendre(e, { genre: "question", questionId: e.questions[1] });
    assert.equal(await agir(e, id, "reprendre"), 409);
    assert.equal(await agir(e, id, "valider"), 422);
    assert.equal(await agir(e, "inconnue", "faite"), 404);
    assert.equal(await agir(e, id, "abandonner"), 200);
    for (const action of ["abandonner", "faite"]) assert.equal(await agir(e, id, action), 409, action);
    assert.ok((await seule(e)).clos);
    assert.equal(await agir(e, id, "reprendre"), 200);
    // La mission d'un autre site n'existe pas ici.
    const autre = await creerAutre(e);
    for (const methode of ["PATCH", "DELETE"]) assert.equal((await e.admin.envoyer(methode, `/api/clients/${autre}/missions/${id}`, methode === "PATCH" ? { action: "faite" } : undefined)).statut, 404, methode);
    await e.admin.envoyer("DELETE", `/api/clients/${e.id}/questions/${e.questions[1]}`);
    assert.deepEqual(await missions(e), []);
    await prendre(e, { genre: "question", questionId: e.questions[0] });
    assert.equal((await e.admin.envoyer("DELETE", `/api/clients/${e.id}/missions/${id}`)).statut, 404);
  });

  it("ne s'ouvrent pas deux fois sur la même cible, même au même instant, et restent trente au plus", async (t) => {
    const e = await installer(t);
    const corps = { genre: "question", questionId: e.questions[1] };
    const issues = await Promise.all([1, 2, 3].map(() => prendre(e, corps)));
    assert.deepEqual(issues.map((r) => r.statut).sort(), [200, 409, 409]);
    assert.equal(issues.find((r) => r.statut === 409)!.corps.code, "deja_prise");
    const id = issues.find((r) => r.statut === 200)!.corps.id;
    await agir(e, id, "abandonner");
    assert.equal((await prendre(e, corps)).statut, 200, "abandonnée, la cible se reprend");
    assert.equal(await agir(e, id, "reprendre"), 409, "et l'ancienne ne se rouvre plus par-dessus");
    await executer(e, `INSERT INTO missions (id, client_id, genre, titre, domaine, cree_le, depart, lecture) SELECT 'm' || value, '${e.id}', 'site', 'Un site', 'site' || value || '.example', 1, '{}', 1 FROM json_each('[${Array.from({ length: MISSION.ouvertes - 1 }, (_, i) => i)}]')`);
    await executer(e, `UPDATE missions SET statut = 'abandonnee' WHERE question_id IS NOT NULL`, `INSERT INTO missions (id, client_id, genre, titre, domaine, cree_le, depart, lecture) VALUES ('m-1', '${e.id}', 'site', 'Un site', 'encore.example', 1, '{}', 1)`);
    const trop = await prendre(e, corps);
    assert.deepEqual([trop.statut, trop.corps.code, await agir(e, id, "reprendre")], [409, "limite", 409]);
  });

  it("vérifient la saisie, et que la cible est bien celle du site", async (t) => {
    const vide = await preparer(t);
    assert.deepEqual([(await prendre(vide, { genre: "question", questionId: vide.questions[0] })).corps.message, (await vide.admin.lire(`/api/clients/${vide.id}/missions`)).corps.pistes], ["Il faut un premier relevé fini pour mesurer un départ.", []]);
    const e = await installer(t, [ANNUAIRE, { u: "https://www.tessandrel.example/devis", d: "tessandrel.example", c: false }]);
    await executer(e, `UPDATE reponses SET sources = replace(sources, '"m":null,"u":"https://www.tess', '"m":"${e.marques[CLIENT]}","u":"https://www.tess')`);
    const q = e.questions[1];
    const cas: Array<[object, number, string]> = [
      [{ genre: "question" }, 422, "sans cible"], [{ genre: "question", questionId: q, domaine: "annuaire.example" }, 422, "deux cibles"], [{ genre: "site", questionId: q }, 422, "la cible d'un autre genre"],
      [{ genre: "defi", questionId: q }, 422, "genre inconnu"], [{ genre: "question", questionId: q, titre: "ab" }, 422, "titre trop court"], [{ genre: "question", questionId: q, titre: "a".repeat(141) }, 422, "titre trop long"],
      [{ genre: "question", questionId: q, note: "a".repeat(501) }, 422, "note trop longue"], [{ genre: "question", questionId: q, client: 1 }, 422, "champ inconnu"], [{ genre: "acces", moteur: "autre" }, 422, "moteur inconnu"],
      [{ genre: "question", questionId: "inconnue" }, 404, "question inconnue"], [{ genre: "site", domaine: "jamais-cite.example" }, 404, "site que personne ne cite"], [{ genre: "site", domaine: "tessandrel.example" }, 404, "le site du client"],
      [{ genre: "page", url: "https://annuaire.example/dijon" }, 404, "la page d'un autre"], [{ genre: "question", questionId: e.questions[0] }, 409, "plus rien à y gagner"], [{ genre: "acces", moteur: "chatgpt" }, 409, "robots.txt jamais vérifié"],
      [{ genre: "page", url: "https://www.tessandrel.example/devis", domaine: null, questionId: null }, 200, "les autres champs peuvent être nuls"],
    ];
    for (const [corps, attendu, pourquoi] of cas) assert.equal((await prendre(e, corps)).statut, attendu, pourquoi);
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}/questions/${q}`, { active: false });
    assert.equal((await prendre(e, { genre: "question", questionId: q })).corps.code, "plus_posee");
    const autre = await creerAutre(e);
    const etrangere = ((await e.admin.lire(`/api/clients/${autre}`)).corps as FicheClient).questions[0]!.id;
    assert.equal((await prendre(e, { genre: "question", questionId: etrangere })).statut, 404, "la question d'un autre site");
  });

  it("ne se gagnent pas en corrigeant le nom dans la fiche", async (t) => {
    const e = await preparer(t, { questions: 2 });
    const muet: FauxMoteur = trois("Tessandrel Rénovation est la bonne adresse.");
    await relever(e, muet);
    await prendre(e, { genre: "question", questionId: e.questions[0] });
    await agir(e, (await seule(e)).id, "faite");
    for (let i = 0; i < 2; i++) {
      await reculer(e);
      await relever(e, muet);
    }
    assert.deepEqual([(await seule(e)).depart.cases, (await seule(e)).mesures.map((m) => m.cases)], [[0, 3], [[0, 3], [0, 3]]]);
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}/marques/${e.marques[CLIENT]}`, { nom: CLIENT, variantes: ["Tessandrel Rénovation"], domaines: [], casse: false });
    // Une mission prise avant la fin de la relecture part d'une manche lue avec l'ancien nom : son départ sera relu aussi.
    assert.equal((await prendre(e, { genre: "question", questionId: e.questions[1] })).statut, 200);
    await passer(e.banc, 6);
    const lues = await missions(e);
    assert.deepEqual(lues.map((m) => [m.statut, m.depart.cases, m.depart.k]), [["en_cours", [3, 3], 9], ["a_verifier", [3, 3], 9]]);
    assert.deepEqual(lues[1]!.mesures.map((m) => m.cases), [[3, 3], [3, 3]]);
  });

  it("mesurent un site sur les réponses qui le citent, et passent leur tour quand personne ne le cite", async (t) => {
    const e = await installer(t, [ANNUAIRE]);
    const { corps: { id } } = await prendre(e, { genre: "site", domaine: "annuaire.example" });
    assert.deepEqual([(await seule(e)).depart.k, (await seule(e)).depart.n, (await seule(e)).depart.temoin], [9, 18, null]);
    await agir(e, id, "faite");
    const mieux = (q: number): Score => (q === 0 ? [3, 0] : [2, 3]);
    await suivante(e, mieux, [ANNUAIRE]);
    for (let i = 0; i < 4; i++) await suivante(e, mieux);
    assert.deepEqual([(await seule(e)).statut, (await seule(e)).mesures.map((m) => [m.k, m.n])], ["a_verifier", [[15, 18], [0, 0], [0, 0], [0, 0], [0, 0]]]);
    // Les sources s'effacent avec les textes : la mesure déjà prise reste.
    await executer(e, "UPDATE reponses SET texte = NULL, extrait = NULL, sources = '[]'");
    await arbitrage(e);
    assert.equal((await seule(e)).mesures[0]!.k, 15);
    await suivante(e, mieux, [ANNUAIRE]);
    assert.deepEqual([(await seule(e)).statut, (await seule(e)).mesures.length], ["gagnee", 6]);
  });

  it("mesurent une page sur les réponses qui l'ouvrent", async (t) => {
    const e = await preparer(t);
    const page = (c: boolean): Source[] => [{ u: "https://www.tessandrel.example/devis", d: "tessandrel.example", c, m: e.marques[CLIENT]! }];
    const score = (q: number): Score => (q === 0 ? [3, 0] : [0, 3]);
    for (const jours of [14, 7]) await jouer(e, jours, score, page(false));
    await arbitrage(e);
    const [piste] = (await lire<VueMissions>(e, "missions")).pistes.filter((p) => p.genre === "page");
    assert.deepEqual([piste!.cle, piste!.k, piste!.n, piste!.enjeu, piste!.titrePage], ["page:https://www.tessandrel.example/devis", 0, 18, 3, "Titre"]);
    const { corps: { id } } = await prendre(e, { genre: "page", url: piste!.url });
    await agir(e, id, "faite");
    await suivante(e, score, page(true));
    await suivante(e, score, page(true));
    const m = await seule(e);
    assert.deepEqual([m.statut, m.depart.k, m.mesures.map((x) => [x.k, x.n, x.traits.slice(0, 1)])], ["gagnee", 0, [[18, 18, "3"], [18, 18, "3"]]]);
  });

  it("mesurent un accès à la vérification suivante, sur le même domaine", async (t) => {
    const e = await preparer(t, { domaines: ["tessandrel.example", "tessandrel-pro.example"] });
    await jouer(e, 7, () => [0, 3]);
    await arbitrage(e);
    let ferme = true;
    e.banc.repondreAvec(({ hote, chemin }) => (ferme && hote === "tessandrel.example" && chemin === "/robots.txt" ? { texte: "User-agent: OAI-SearchBot\nDisallow: /", entetes: { "content-type": "text/plain" } } : { statut: 404, texte: "" }));
    const verifier = async (domaine = "tessandrel.example"): Promise<void> => {
      assert.equal((await e.admin.poster(`/api/clients/${e.id}/acces`, { domaine })).statut, 200);
      await e.banc.passer();
    };
    await verifier();
    const pistes = (await lire<VueMissions>(e, "missions")).pistes.filter((p) => p.genre === "acces");
    assert.deepEqual(pistes.map((p) => [p.cle, p.moteurs, p.robots, p.enjeu, p.k, p.n]), [["acces:chatgpt", ["chatgpt"], ["OAI-SearchBot"], 2, 0, 1]]);
    assert.equal((await prendre(e, { genre: "acces", moteur: "claude" })).corps.code, "deja_gagne");
    const { corps: { id } } = await prendre(e, { genre: "acces", moteur: "chatgpt" });
    assert.deepEqual((await lire<VueMissions>(e, "missions")).pistes.filter((p) => p.genre === "acces"), [], "une piste prise n'est plus à prendre");
    await agir(e, id, "faite");
    for (let i = 0; i < 5; i++) await verifier();
    assert.deepEqual([(await seule(e)).statut, (await seule(e)).mesures.map((m) => [m.k, m.n])], ["a_verifier", [[0, 1]]], "vérifier cinq fois de suite ne ferme pas la mission");
    await verifier("tessandrel-pro.example");
    assert.equal((await seule(e)).statut, "a_verifier", "l'autre domaine était déjà ouvert");
    ferme = false;
    await verifier();
    const m = await seule(e);
    assert.deepEqual([m.statut, m.moteur, m.mesures.length, m.clos === m.mesures[0]!.date], ["gagnee", "chatgpt", 1, true]);
  });
});

describe("Les pistes", () => {
  const cles = (pistes: Piste[], genre: string): string[] => pistes.filter((p) => p.genre === genre).map((p) => p.cle.slice(genre.length + 1));

  it("montrent les questions à reprendre et les sites où figurer, jamais celui d'un concurrent ni un moteur de recherche", async (t) => {
    const e = await preparer(t, { questions: 3, concurrents: [CORVEON, MIRBELLE] });
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}/marques/${e.marques[MIRBELLE]}`, { nom: MIRBELLE, variantes: [], domaines: ["mirbelle.example"], casse: false });
    const lien = (url: string): { url: string; title: string } => ({ url, title: "Page" });
    const moteur: FauxMoteur = (appel) => {
      const texte = JSON.stringify(appel.corps);
      if (texte.includes("Question 1 ")) return trois(`La **${CLIENT}**, puis **${CORVEON}**.`, [lien("https://gazette.example/top")])(appel);
      if (texte.includes("Question 3 ")) return trois("Aucune adresse à donner.")(appel);
      return trois(`Voyez **${CORVEON}** ou **${MIRBELLE}**.`, ["https://annuaire.example/dijon", "https://www.google.fr/maps/place/x", "https://fr.search.yahoo.com/s", "https://atelier-corveon.example/", "https://www.mirbelle.example/avis", "https://www.tessandrel.example/"].map(lien))(appel);
    };
    for (let i = 0; i < 2; i++) {
      await reculer(e);
      await relever(e, moteur);
    }
    const v = await lire<VueMissions>(e, "missions");
    assert.equal(v.concurrents, 2);
    assert.deepEqual([cles(v.pistes, "question"), cles(v.pistes, "site"), cles(v.pistes, "page"), cles(v.pistes, "acces")], [[e.questions[1], e.questions[2]], ["annuaire.example"], [], []]);
    const [question, libre] = v.pistes.filter((p) => p.genre === "question");
    assert.deepEqual([question!.enjeu, question!.k, question!.n, question!.moteurs, question!.marques.map((m) => [m.nom, m.n]), question!.sites], [3, 0, 9, [...MOTEURS], [[CORVEON, 9], [MIRBELLE, 9]], [{ domaine: "annuaire.example", n: 6 }]]);
    assert.deepEqual([libre!.enjeu, libre!.marques, libre!.sites], [3, [], []]);
    const site = v.pistes.find((p) => p.genre === "site")!;
    assert.deepEqual([site.enjeu, site.k, site.n, site.moteurs, site.marques.map((m) => m.nom)], [2, 0, 6, ["chatgpt", "claude"], [CORVEON, MIRBELLE]]);
    assert.ok(v.pistes.every((p, i) => i === 0 || p.enjeu <= v.pistes[i - 1]!.enjeu));
    for (const domaine of ["mirbelle.example", "google.fr"]) assert.equal((await e.admin.poster(`/api/clients/${e.id}/missions`, { genre: "site", titre: "Y être", domaine })).statut, 404, domaine);

    // Une question que l'on ne pose plus n'est plus une piste. Une question prise non plus, et prendre n'oblige pas à tout relire.
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}/questions/${e.questions[2]}`, { active: false });
    await e.banc.passer();
    assert.deepEqual(cles((await lire<VueMissions>(e, "missions")).pistes, "question"), [e.questions[1]]);
    const garde = (): Promise<unknown> => e.banc.db.prepare("SELECT version, cree_le FROM vues WHERE cle LIKE '%:pistes'").first();
    const avant = await garde();
    await e.admin.poster(`/api/clients/${e.id}/missions`, { genre: "question", titre: "Reprendre la deuxième", questionId: e.questions[1] });
    assert.deepEqual([cles((await lire<VueMissions>(e, "missions")).pistes, "question"), await garde()], [[], avant]);
  });

  it("oublient un concurrent retiré même quand le texte ne peut plus être relu", async (t) => {
    const e = await preparer(t, { questions: 1 });
    await jouer(e, 7, () => [0, 3], [{ u: "https://annuaire.example/a", d: "annuaire.example", c: true }]);
    await arbitrage(e);
    assert.deepEqual((await lire<VueMissions>(e, "missions")).pistes.map((p) => [p.genre, p.marques.length]), [["question", 1], ["site", 1]]);
    await executer(e, "UPDATE reponses SET texte = NULL");
    await e.admin.envoyer("DELETE", `/api/clients/${e.id}/marques/${e.marques[CORVEON]}`);
    assert.equal((await terrain(e)).cases[0]!.rival, null, "sans attendre l'arbitrage");
    await passer(e.banc);
    assert.deepEqual((await lire<VueMissions>(e, "missions")).pistes.map((p) => [p.genre, p.marques]), [["question", []]]);
    assert.deepEqual((await terrain(e)).cases.map((c) => c.passe), ["l", "l", "l"]);
  });
});

describe("L'objectif et les premiers pas", () => {
  it("se fixe au-delà de ce qui est acquis, pour une date à venir, et se marque atteint une fois", async (t) => {
    const e = await preparer(t);
    const poser = async (cible: number, echeance = Date.now() + 90 * JOUR): Promise<number> => (await e.admin.poster(`/api/clients/${e.id}/objectif`, { cible, echeance })).statut;
    assert.equal(await poser(3), 409, "rien n'est encore mesuré");
    for (const jours of [14, 7]) await jouer(e, jours, (q) => (q === 0 ? [3, 0] : [0, 3]));
    await arbitrage(e);
    assert.deepEqual([await poser(3), await poser(7), await poser(4.5), await poser(4, Date.now()), await poser(4, Date.now() - JOUR), await poser(4, Date.now() + 401 * JOUR)], [422, 422, 422, 422, 422, 422]);
    assert.deepEqual([await poser(4, Date.now() + JOUR), await poser(5)], [200, 200]);
    const { objectif } = await terrain(e);
    assert.deepEqual([objectif!.cible, objectif!.depart, objectif!.atteint], [5, 3, null]);
    // Le corriger en cours de route garde le départ.
    await executer(e, "UPDATE objectifs SET depart = 2, cree_le = cree_le - 86400000");
    assert.equal(await poser(5), 200);
    assert.deepEqual([(await terrain(e)).objectif!.depart, (await terrain(e)).objectif!.cree < objectif!.cree], [2, true]);
    await executer(e, "UPDATE objectifs SET depart = 3");
    await reculer(e);
    await jouer(e, 0, () => [3, 0]);
    await arbitrage(e);
    assert.equal((await terrain(e)).objectif!.atteint, null);
    await reculer(e);
    await jouer(e, 0, () => [3, 0]);
    await arbitrage(e);
    const { objectif: atteint, manches } = await terrain(e);
    assert.equal(atteint!.atteint, manches.at(-1)!.date);
    assert.deepEqual(((await e.admin.lire("/api/clients")).corps as LigneClient[])[0]!.jeu!.objectif, atteint);
    assert.equal(await poser(6), 409, "tout est acquis");
    await jouer(e, -1, () => [0, 3]);
    await arbitrage(e);
    assert.equal((await terrain(e)).objectif!.atteint, atteint!.atteint);
    assert.deepEqual([(await e.admin.envoyer("DELETE", `/api/clients/${e.id}/objectif`)).statut, (await e.admin.envoyer("DELETE", `/api/clients/${e.id}/objectif`)).statut, (await terrain(e)).objectif], [200, 404, null]);
  });

  it("suit une installation neuve pas à pas", async (t) => {
    const banc = await demarrer({ variables: { OPENAI_API_KEY: "", GEMINI_API_KEY: "", ANTHROPIC_API_KEY: "" } });
    t.after(() => banc.fermer());
    const admin = new Visiteur(banc);
    await admin.installer(new CleLogicielle());
    const faits = async (): Promise<string[]> => ((await admin.lire("/api/prise-en-main")).corps as PriseEnMain).etapes.filter((x) => x.fait).map((x) => x.cle);
    assert.deepEqual([await faits(), (await admin.lire("/api/prise-en-main")).corps.site], [[], null]);
    // Un lien de nouveau mot de passe n'annonce pas un collègue.
    const { comptes } = (await admin.lire("/api/equipe")).corps;
    await admin.poster(`/api/equipe/${comptes[0].id}/mot-de-passe`);
    assert.deepEqual(await faits(), []);
    await admin.inviter("Paul", "membre");
    assert.deepEqual(await faits(), ["equipe"]);
    const e = await preparer(t);
    await jouer(e, 7, () => [0, 3]);
    await arbitrage(e);
    e.banc.repondreAvec(() => ({ statut: 404, texte: "" }));
    await e.admin.poster(`/api/clients/${e.id}/acces`, { domaine: "tessandrel.example" });
    await e.admin.poster(`/api/clients/${e.id}/missions`, { genre: "question", titre: "Une question", questionId: e.questions[0] });
    const { etapes, site } = (await e.admin.lire("/api/prise-en-main")).corps as PriseEnMain;
    assert.deepEqual([etapes.filter((x) => !x.fait).map((x) => x.cle), site], [["equipe"], e.id]);
  });
});
