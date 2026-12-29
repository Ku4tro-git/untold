// Vues des onglets Sources, Query fan-outs, Verbatims et Écart concurrentiel. Tout vient des réponses déjà reçues :
// ouvrir un onglet ou changer de filtre ne déclenche aucun appel payant.

import { MOTEURS, type MoteurId } from "../commun/moteurs.ts";
import type { Filtres, LigneSource, VueEcart, VueRecherches, VueSources, VueVerbatims } from "../commun/types.ts";
import { versMarque, type LigneMarque } from "./analyse.ts";
import { cadrer, CASES, DANS_LA_PERIODE, lierA, listerReleves, QUESTIONS, rangerCases, type Client, type LigneCase, type LigneQuestion } from "./vues.ts";

type LigneNom = { id: string; nom: string; est_client: number };
const MARQUES = "SELECT id, nom, est_client FROM marques WHERE client_id = ?1 ORDER BY est_client DESC, cree_le";
const FICHE_DES_MARQUES = "SELECT * FROM marques WHERE client_id = ?1 ORDER BY est_client DESC, cree_le";
const nommer = (marques: LigneNom[], id: string | null): LigneSource["marque"] => {
  const marque = marques.find((m) => m.id === id);
  return marque ? { id: marque.id, nom: marque.nom, estClient: marque.est_client === 1 } : null;
};

type LigneComptee = { citee: number; consultee: number; citations: number; questions: number; marque: string | null } & Record<MoteurId, number>;
const compter = ({ citee, consultee, citations, questions, chatgpt, gemini, claude }: LigneComptee) => ({ citee, consultee, citations, questions, moteurs: { chatgpt, gemini, claude } });

/** Pages gardées, les plus citées d'abord. L'écran en tire les formats, et dit quelle part des citations elles couvrent. */
export const PAGES_MAX = 300;

/** Sites retenus sur la période d'avant. Au-delà, l'absence d'un site de cette liste ne dit plus rien. */
const SITES_D_AVANT = 400;

export async function calculerSources(db: D1Database, client: Client, filtres: Filtres, maintenant: number): Promise<VueSources> {
  const { voulue, avant, depuis } = await cadrer(db, client, filtres, await listerReleves(db, client.id), maintenant);
  const lier = lierA(db, client, filtres);
  const CITEE = "json_extract(s.value, '$.c') = 1";
  const parMoteur = MOTEURS.map((m) => `COUNT(DISTINCT CASE WHEN p.moteur = '${m}' AND ${CITEE} THEN p.id END) AS ${m}`).join(", ");
  const COMPTES = `COUNT(DISTINCT CASE WHEN ${CITEE} THEN p.id END) AS citee, COUNT(DISTINCT p.id) AS consultee, SUM(${CITEE}) AS citations,
    COUNT(DISTINCT CASE WHEN ${CITEE} THEN p.question_id END) AS questions, MAX(json_extract(s.value, '$.m')) AS marque, ${parMoteur}`;
  const LUES = `FROM reponses p, json_each(p.sources) s WHERE ${DANS_LA_PERIODE} AND p.recherche = 1 AND json_extract(s.value, '$.d') <> ''`;
  // Un texte effacé emporte ses sources : le compter ferait baisser la part de chaque site.
  const EFFECTIFS = `SELECT p.moteur, COUNT(*) AS n, SUM(p.recherche = 1 AND p.texte IS NOT NULL) AS citables, SUM(p.recherche = 1 AND p.texte IS NULL) AS effacees FROM reponses p WHERE ${DANS_LA_PERIODE} GROUP BY p.moteur`;
  const [effectifs, effectifsAvant, sources, precedentes, pages, parTheme, tailles, marques] = await db.batch([
    lier(EFFECTIFS, voulue),
    lier(EFFECTIFS, avant),
    lier(`SELECT json_extract(s.value, '$.d') AS domaine, COUNT(DISTINCT CASE WHEN ${CITEE} AND p.nomme = 1 THEN p.id END) AS nomme, ${COMPTES} ${LUES} GROUP BY 1 ORDER BY citee DESC, consultee DESC, domaine LIMIT 150`, voulue),
    lier(`SELECT json_extract(s.value, '$.d') AS domaine, COUNT(DISTINCT p.id) AS avant ${LUES} AND ${CITEE} GROUP BY 1 ORDER BY avant DESC, domaine LIMIT ${SITES_D_AVANT}`, avant),
    lier(`SELECT json_extract(s.value, '$.u') AS url, MAX(json_extract(s.value, '$.t')) AS titre, json_extract(s.value, '$.d') AS domaine, ${COMPTES} ${LUES}
      GROUP BY 1 ORDER BY citee DESC, consultee DESC, url LIMIT ${PAGES_MAX}`, voulue),
    // Une lecture pour deux réponses : la catégorie où chaque site est le plus cité, et le total des citations, compté avant la coupure.
    lier(`SELECT json_extract(s.value, '$.d') AS domaine, COALESCE(q.theme, '') AS theme, COUNT(DISTINCT p.id) AS n, SUM(COUNT(*)) OVER () AS total
      FROM reponses p CROSS JOIN questions q ON q.id = p.question_id CROSS JOIN json_each(p.sources) s
      WHERE ${DANS_LA_PERIODE} AND p.recherche = 1 AND json_extract(s.value, '$.d') <> '' AND ${CITEE} GROUP BY 1, 2 ORDER BY n DESC, domaine, theme LIMIT 600`, voulue),
    lier(`SELECT COALESCE(q.theme, '') AS theme, COUNT(*) AS n FROM reponses p CROSS JOIN questions q ON q.id = p.question_id
      WHERE ${DANS_LA_PERIODE} AND p.recherche = 1 AND p.texte IS NOT NULL GROUP BY 1`, voulue),
    db.prepare(MARQUES).bind(client.id),
  ]);
  type Effectif = { moteur: MoteurId; n: number; citables: number; effacees: number };
  const suivies = marques!.results as LigneNom[];
  const lus = effectifs!.results as Effectif[];
  const citablesAvant = (effectifsAvant!.results as Effectif[]).reduce((t, l) => t + l.citables, 0);
  const avantPar = new Map((precedentes!.results as Array<{ domaine: string; avant: number }>).map((l) => [l.domaine, l.avant]));
  const avantComplet = precedentes!.results.length < SITES_D_AVANT;
  const lues = sources!.results as Array<LigneComptee & { domaine: string; nomme: number }>;
  const themes = parTheme!.results as Array<{ domaine: string; theme: string; n: number; total: number }>;
  // En part et non en nombre : sinon la catégorie qui compte le plus de questions gagnerait partout. Une seule réponse ne
  // suffit pas à l'emporter, sauf si le site n'a pas mieux. À parts égales, le plus grand nombre passe devant.
  const taille = new Map((tailles!.results as Array<{ theme: string; n: number }>).map((l) => [l.theme, l.n]));
  const themeDe = new Map<string, NonNullable<LigneSource["theme"]>>();
  for (const { domaine, theme: nom, n } of themes) {
    const [sur, tenante] = [taille.get(nom) ?? n, themeDe.get(domaine)];
    if (!tenante || (n > 1 && n / sur > tenante.n / tenante.sur)) themeDe.set(domaine, { nom, n, sur });
  }
  const presentes = new Set(lues.filter((l) => l.citee > 0).map((l) => l.domaine));
  return {
    client, depuis,
    n: lus.reduce((t, l) => t + l.n, 0),
    citables: lus.reduce((t, l) => t + l.citables, 0),
    effacees: lus.reduce((t, l) => t + l.effacees, 0),
    citablesAvant,
    citations: themes[0]?.total ?? 0,
    moteurs: MOTEURS.filter((m) => lus.some((l) => l.moteur === m && l.citables > 0)),
    sources: lues.map((l) => ({ domaine: l.domaine, ...compter(l), nomme: l.nomme, theme: themeDe.get(l.domaine) ?? null, avant: citablesAvant > 0 ? (avantPar.get(l.domaine) ?? (avantComplet ? 0 : null)) : null, marque: nommer(suivies, l.marque) })),
    pages: (pages!.results as Array<LigneComptee & { url: string; titre: string | null; domaine: string }>)
      .map((l) => ({ url: l.url, titre: l.titre ?? "", domaine: l.domaine, ...compter(l), marque: nommer(suivies, l.marque) })),
    // Au-delà de 150 sites, l'absence d'un site de la liste ne prouve plus qu'il a disparu.
    perdus: lues.length >= 150 ? [] : [...avantPar].filter(([domaine]) => !presentes.has(domaine)).slice(0, 30).map(([domaine, n]) => ({ domaine, avant: n })),
  };
}

/** Au-delà, la liste garde les recherches les plus fréquentes. Le navigateur les regroupe et les compte. */
export const RECHERCHES_MAX = 800;

export async function calculerRecherches(db: D1Database, client: Client, filtres: Filtres, maintenant: number): Promise<VueRecherches> {
  const { voulue, depuis } = await cadrer(db, client, filtres, await listerReleves(db, client.id), maintenant);
  const lier = lierA(db, client, filtres);
  const LANCEES = `FROM reponses p, json_each(p.requetes) r WHERE ${DANS_LA_PERIODE}`;
  const [marques, questions, cases, lignes, totaux] = await db.batch([
    db.prepare(FICHE_DES_MARQUES).bind(client.id),
    db.prepare(QUESTIONS).bind(client.id, filtres.theme),
    lier(CASES, voulue),
    lier(
      `SELECT MIN(r.value) AS texte, p.question_id AS question, p.moteur, COUNT(DISTINCT p.id) AS n, COUNT(DISTINCT CASE WHEN p.nomme = 1 THEN p.id END) AS nomme,
         COUNT(DISTINCT CASE WHEN p.cite = 1 THEN p.id END) AS cite
       ${LANCEES} GROUP BY lower(r.value), p.question_id, p.moteur ORDER BY n DESC, texte LIMIT ${RECHERCHES_MAX + 1}`, voulue),
    lier(`SELECT p.question_id AS question, COUNT(DISTINCT lower(r.value)) AS distinctes, COUNT(*) AS lancees, COUNT(DISTINCT p.id) AS reponses ${LANCEES} GROUP BY 1`, voulue),
  ]);
  const lus = cases!.results as LigneCase[];
  const parQuestion = new Map((totaux!.results as Array<{ question: string; distinctes: number; lancees: number; reponses: number }>).map((l) => [l.question, l]));
  return {
    client, depuis, marques: (marques!.results as LigneMarque[]).map(versMarque),
    n: lus.reduce((t, l) => t + l.n, 0),
    moteurs: MOTEURS.filter((m) => lus.some((l) => l.moteur === m)),
    questions: rangerCases(questions!.results as LigneQuestion[], lus).map((q) => {
      const { distinctes = 0, lancees = 0, reponses = 0 } = parQuestion.get(q.id) ?? {};
      return { ...q, distinctes, lancees, reponses };
    }),
    lignes: (lignes!.results as VueRecherches["lignes"]).slice(0, RECHERCHES_MAX),
    coupee: lignes!.results.length > RECHERCHES_MAX,
  };
}

const PHRASES_MAX = 300;

export async function calculerVerbatims(db: D1Database, client: Client, filtres: Filtres, maintenant: number): Promise<VueVerbatims> {
  const { voulue, depuis } = await cadrer(db, client, filtres, await listerReleves(db, client.id), maintenant);
  const lier = lierA(db, client, filtres);
  const [marques, compte, phrases] = await db.batch([
    db.prepare(FICHE_DES_MARQUES).bind(client.id),
    lier(`SELECT COUNT(*) AS n FROM reponses p WHERE ${DANS_LA_PERIODE} AND p.nomme = 1`, voulue),
    lier(
      `SELECT p.id, p.question_id AS question, q.texte, p.moteur, p.extrait, p.rang, p.cite, p.cree_le AS cree, p.releve_id AS releve
       FROM reponses p CROSS JOIN questions q ON q.id = p.question_id
       WHERE ${DANS_LA_PERIODE} AND p.nomme = 1 AND p.extrait IS NOT NULL ORDER BY p.cree_le DESC, p.id LIMIT ${PHRASES_MAX}`, voulue),
  ]);
  type Ligne = Omit<VueVerbatims["phrases"][number], "cite"> & { cite: number };
  return { client, depuis, marques: (marques!.results as LigneMarque[]).map(versMarque), n: (compte!.results[0] as { n: number }).n, phrases: (phrases!.results as Ligne[]).map((l) => ({ ...l, cite: l.cite === 1 })) };
}

/** Une question compte quand aucune réponse de la période ne nomme le client, et qu'au moins une nomme un concurrent suivi. */
export async function calculerEcart(db: D1Database, client: Client, filtres: Filtres, maintenant: number): Promise<VueEcart> {
  const { voulue, depuis } = await cadrer(db, client, filtres, await listerReleves(db, client.id), maintenant);
  const lier = lierA(db, client, filtres);
  const [marques, questions, comptes, mentions] = await db.batch([
    db.prepare(MARQUES).bind(client.id),
    db.prepare(QUESTIONS).bind(client.id, filtres.theme),
    lier(`SELECT p.question_id AS question, p.moteur, COUNT(*) AS n, SUM(p.nomme) AS nomme FROM reponses p WHERE ${DANS_LA_PERIODE} GROUP BY 1, 2`, voulue),
    lier(`SELECT p.question_id AS question, p.moteur, json_extract(m.value, '$.m') AS marque, COUNT(*) AS n FROM reponses p, json_each(p.mentions) m WHERE ${DANS_LA_PERIODE} GROUP BY 1, 2, 3`, voulue),
  ]);
  const concurrents = (marques!.results as LigneNom[]).filter((m) => m.est_client === 0).map(({ id, nom }) => ({ id, nom }));
  const suivis = new Set(concurrents.map((c) => c.id));
  const lus = comptes!.results as Array<{ question: string; moteur: MoteurId; n: number; nomme: number }>;
  const recus = new Map<string, { n: VueEcart["lignes"][number]["n"]; nomme: number }>();
  for (const l of lus) {
    const recu = recus.get(l.question) ?? { n: {}, nomme: 0 };
    recu.n[l.moteur] = l.n;
    recu.nomme += l.nomme;
    recus.set(l.question, recu);
  }
  const nommes = new Map<string, VueEcart["lignes"][number]["nommes"]>();
  for (const l of mentions!.results as Array<{ question: string; moteur: MoteurId; marque: string; n: number }>) {
    if (!suivis.has(l.marque)) continue;
    const ligne = nommes.get(l.question) ?? {};
    (ligne[l.marque] ??= {})[l.moteur] = l.n;
    nommes.set(l.question, ligne);
  }
  return {
    client, depuis, concurrents, mesurees: recus.size,
    moteurs: MOTEURS.filter((m) => lus.some((l) => l.moteur === m)),
    lignes: (questions!.results as LigneQuestion[]).flatMap(({ id, texte, theme }) => {
      const [recu, rivaux] = [recus.get(id), nommes.get(id)];
      return recu && rivaux && recu.nomme === 0 ? [{ id, texte, theme, n: recu.n, nommes: rivaux }] : [];
    }),
  };
}
