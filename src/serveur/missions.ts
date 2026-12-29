// Les missions d'un site : ce que l'on peut viser, d'où l'on part, et ce que les relevés suivants mesurent.

import { robotsDeReponse, type GenreMission, type StatutMission } from "../commun/jeu.ts";
import { MOTEURS, type MoteurId } from "../commun/moteurs.ts";
import { juger } from "../commun/mesure.ts";
import { motsPropres } from "../commun/reperage.ts";
import type { ControleAcces, MesureMission, Mission, Piste } from "../commun/types.ts";
import { appartientA } from "../commun/urls.ts";
import type { LigneMarque } from "./analyse.ts";
import { cleCase, DERNIERE_MANCHE, estAcquise, lettreDe, REPONSES_DES_MANCHES, versControle, versDerniere, type Derniere, type Fenetre, type MancheLue, type Relecture } from "./manches.ts";
import { Refus } from "./refus.ts";
import { PORTEE, QUESTIONS, type LigneQuestion } from "./vues.ts";

export const OUVERTE = "statut IN ('en_cours', 'a_verifier')";
export const COLONNES_MISSION = "m.id, m.genre, m.titre, m.note, m.question_id, m.domaine, m.url, m.moteur, m.statut, m.par, m.cree_le, m.fait_le, m.clos_le, m.depart, m.lecture, m.mesures";
export type LigneMission = {
  id: string; genre: GenreMission; titre: string; note: string | null; question_id: string | null; domaine: string | null; url: string | null; moteur: MoteurId | null;
  statut: StatutMission; par: string | null; cree_le: number; fait_le: number | null; clos_le: number | null; depart: string; lecture: number; mesures: string;
};
/** Le domaine vérifié d'un accès reste ici : il sert à la mesure, pas à dire ce que la mission vise. */
export const versMission = (l: LigneMission & { question: string | null }): Mission => ({
  id: l.id, genre: l.genre, titre: l.titre, note: l.note, statut: l.statut, question: l.question_id ? { id: l.question_id, texte: l.question ?? "" } : null,
  domaine: l.genre === "acces" ? null : l.domaine, url: l.url, moteur: l.moteur, par: l.par, cree: l.cree_le, fait: l.fait_le, clos: l.clos_le,
  depart: JSON.parse(l.depart) as MesureMission, mesures: JSON.parse(l.mesures) as MesureMission[],
});

/** Ce que vise une mission. Un seul champ est rempli, sauf pour un accès, qui garde aussi le domaine vérifié. */
export type Cible = Pick<LigneMission, "genre" | "question_id" | "domaine" | "url" | "moteur">;
/** La même pour une piste et pour la mission qui la prend. */
export const cleCible = (c: Cible): string => `${c.genre}:${{ question: c.question_id, site: c.domaine, page: c.url, acces: c.moteur }[c.genre]}`;

// Mesures

const somme = <T>(liste: T[], lire: (element: T) => number): number => liste.reduce((t, e) => t + lire(e), 0);

/** `siennes` : les cases de la question à cette manche. `total` : toutes les réponses de la manche. Le témoin est la différence. */
function mesurerQuestion(siennes: Array<{ moteur: MoteurId; n: number; nomme: number; traits: string; menee: boolean }>, total: { n: number; nomme: number }, { date, releve }: { date: number; releve: string }): MesureMission {
  const [k, n] = [somme(siennes, (c) => c.nomme), somme(siennes, (c) => c.n)];
  return { date, releve, k, n, traits: siennes.map((c) => c.traits).join(""), moteurs: Object.fromEntries(siennes.map((c) => [c.moteur, [c.nomme, c.n]])), cases: [siennes.filter((c) => c.menee).length, siennes.length], temoin: [total.nomme - k, total.n - n] };
}

function mesurerAcces({ date, regles }: ControleAcces, moteur: MoteurId): MesureMission {
  const robots = robotsDeReponse(moteur);
  return { date, releve: null, k: robots.filter((robot) => regles.some((r) => r.robot === robot && r.permis)).length, n: robots.length, traits: "", moteurs: {}, cases: null, temoin: null };
}

/** Au-delà, les traits ne se comptent plus à l'œil. */
const TRAITS_MAX = 40;
type Citation = { releve: string; cible: string; k: number; n: number; traits: string; marque: string | null; moteurs: MesureMission["moteurs"] };

/** Pour chaque relevé, les réponses qui citent ces domaines et celles qui ouvrent ces pages. Une seule lecture pour toutes les missions. */
async function lireCitations(db: D1Database, clientId: string, fenetres: Fenetre[], cibles: Cible[]): Promise<(releve: string, cible: Cible) => Citation | null> {
  const valeurs = (cle: "domaine" | "url"): string[] => cibles.flatMap((c) => (c.genre === (cle === "url" ? "page" : "site") ? [c[cle]!] : []));
  const [domaines, urls] = [valeurs("domaine"), valeurs("url")];
  const { results } = fenetres.length === 0 || domaines.length + urls.length === 0 ? { results: [] } : await db.prepare(
    `SELECT releve, cible, SUM(n) AS n, SUM(k) AS k, MAX(marque) AS marque, json_group_object(moteur, json_array(k, n)) AS moteurs, CASE WHEN SUM(n) <= ${TRAITS_MAX} THEN group_concat(traits, '' ORDER BY moteur) ELSE '' END AS traits
     FROM (SELECT releve, cible, moteur, COUNT(*) AS n, SUM(CASE WHEN page THEN citee ELSE nomme END) AS k, MAX(marque) AS marque,
       substr(group_concat(nomme + 2 * CASE WHEN page THEN citee ELSE cite END, '' ORDER BY cree_le, id), 1, ${TRAITS_MAX}) AS traits
     FROM (SELECT f.releve, p.id, p.moteur, p.cree_le, p.nomme, p.cite, json_extract(s.value, '$.c') AS citee, json_extract(s.value, '$.m') AS marque, json_extract(s.value, '$.u') IN (SELECT value FROM json_each(?3)) AS page,
         CASE WHEN json_extract(s.value, '$.u') IN (SELECT value FROM json_each(?3)) THEN json_extract(s.value, '$.u')
           WHEN json_extract(s.value, '$.c') = 1 AND json_extract(s.value, '$.d') IN (SELECT value FROM json_each(?4)) THEN json_extract(s.value, '$.d') END AS cible
       FROM ${REPONSES_DES_MANCHES} CROSS JOIN json_each(p.sources) s WHERE p.recherche = 1 AND cible IS NOT NULL GROUP BY p.id, cible)
     GROUP BY releve, cible, moteur) GROUP BY releve, cible`,
  ).bind(clientId, JSON.stringify(fenetres), JSON.stringify(urls), JSON.stringify(domaines)).all<Omit<Citation, "moteurs"> & { moteurs: string }>();
  const citations = results.map((l): Citation => ({ ...l, moteurs: JSON.parse(l.moteurs) as Citation["moteurs"] }));
  return (releve, cible) => citations.find((l) => l.releve === releve && l.cible === (cible.url ?? cible.domaine)) ?? null;
}
const versMesure = (l: Citation | null, { releve, date }: Fenetre): MesureMission => ({ date, releve, k: l?.k ?? 0, n: l?.n ?? 0, traits: l?.traits ?? "", moteurs: l?.moteurs ?? {}, cases: null, temoin: null });

type Suite = { id: string; avant: StatutMission; fait: number | null; statut: StatutMission; clos: number | null; depart: MesureMission; lecture: number; mesures: MesureMission[] };

/**
 * Mesure les missions ouvertes à toutes les manches relues, chacune une seule fois. `version` : celle des marques de la
 * fiche. `dates` : relevés finis du site, avec leur date.
 */
export async function mesurerMissions(db: D1Database, clientId: string, { missions, relecture: { manches, histoires }, controle, version, dates }: {
  missions: LigneMission[]; relecture: Relecture; controle: ControleAcces | null; version: number; dates: Map<string, number>;
}): Promise<Suite[]> {
  const suites: Suite[] = [];
  const garder = (m: LigneMission, suite: Omit<Suite, "id" | "avant" | "fait">): void => {
    if (suite.statut === m.statut && suite.lecture === m.lecture && JSON.stringify(suite.depart) === m.depart && JSON.stringify(suite.mesures) === m.mesures) return;
    suites.push({ id: m.id, avant: m.statut, fait: m.fait_le, ...suite });
  };

  // Un accès se mesure à la dernière vérification faite depuis, sur le même domaine. Des vérifications impatientes, le temps
  // que le fichier se mette à jour, ne ferment pas la mission : la suivante remplace la précédente.
  for (const m of missions) {
    if (m.genre !== "acces" || m.statut !== "a_verifier" || !controle || controle.regles.length === 0 || controle.domaine !== m.domaine || controle.date <= m.fait_le!) continue;
    const mesure = mesurerAcces(controle, m.moteur!);
    const gagnee = mesure.k === mesure.n;
    garder(m, { statut: gagnee ? "gagnee" : m.statut, clos: gagnee ? mesure.date : null, depart: JSON.parse(m.depart) as MesureMission, lecture: m.lecture, mesures: [mesure] });
  }

  const premiere = manches[0];
  if (!premiere) return suites;
  const suivies = missions.filter((m) => m.genre !== "acces").map((m) => {
    const depart = JSON.parse(m.depart) as MesureMission;
    // Les marques ont changé depuis : le départ se relit avec elles, à la même manche, ou à la plus ancienne qui reste entre lui et la fin du travail.
    const debut = dates.get(depart.releve ?? "") ?? 0;
    const origine = m.lecture === version ? undefined
      : manches.find((x) => x.releve === depart.releve) ?? manches.find((x) => x.date >= debut && x.date <= (m.fait_le ?? Infinity));
    const apres = m.statut === "a_verifier" ? manches.filter((x) => x.date > m.fait_le!) : [];
    if (m.lecture === version || origine) return { m, depart, origine, apres, attend: false };
    // Plus rien pour relire le départ, ses textes sont effacés : la première manche d'après le travail en tient lieu. Le garder
    // tel quel ferait gagner la mission à une simple correction du nom.
    return { m, depart, origine: apres[0], apres: apres.slice(1), attend: apres.length === 0 };
  });
  const citees = suivies.filter(({ m }) => m.genre !== "question");
  const utiles = new Set(citees.flatMap(({ origine, apres }) => [...(origine ? [origine] : []), ...apres]));
  const citation = await lireCitations(db, clientId, manches.filter((x) => utiles.has(x)).map(({ releve, date, fin }) => ({ releve, date, fin })), citees.map(({ m }) => m));
  for (const { m, depart, origine, apres, attend } of suivies) {
    if (attend) continue;
    const cases = histoires.filter((h) => h.question === m.question_id);
    const mesurer = (x: MancheLue): MesureMission => {
      if (m.genre !== "question") return versMesure(citation(x.releve, m), x);
      const i = manches.indexOf(x);
      return mesurerQuestion(cases.flatMap((h) => (h.lues[i] ? [{ moteur: h.moteur, n: h.lues[i][1], nomme: h.lues[i][2], traits: h.lues[i][3], menee: h.passe[i] === "t" }] : [])), x, x);
    };
    const relu = origine ? mesurer(origine) : depart;
    // Les sources s'effacent avec les textes : une mesure prise quand elles étaient là vaut mieux que leur absence.
    const reparti = relu.n === 0 && depart.n > 0 ? depart : relu;
    const deja = JSON.parse(m.mesures) as MesureMission[];
    const anciennes = m.lecture === version ? deja.filter((x) => x.n > 0 && (dates.get(x.releve!) ?? 0) < premiere.date) : [];
    const mesures = [...anciennes, ...apres.map((x) => {
      const mesure = mesurer(x);
      return mesure.n === 0 ? deja.find((d) => d.releve === x.releve && d.n > 0) ?? mesure : mesure;
    })];
    garder(m, { ...(m.statut === "a_verifier" ? juger(reparti, mesures) : { statut: m.statut, clos: null, mesures: deja }), depart: reparti, lecture: version });
  }
  return suites;
}

// Départ

const fenetreDe = ({ manche }: Derniere): Fenetre => ({ releve: manche.releve, date: manche.date, fin: manche.date + PORTEE });
const ACCES = "SELECT contenu FROM acces_robots WHERE client_id = ?1";
const MARQUES = "SELECT * FROM marques WHERE client_id = ?1 ORDER BY est_client DESC, cree_le, id";

/** Un moteur de recherche ou l'éditeur d'une IA : personne ne s'y fait inscrire. */
const MOTEURS_DE_RECHERCHE = [
  "bing.com", "search.yahoo.com", "duckduckgo.com", "qwant.com", "ecosia.org", "search.brave.com", "startpage.com", "yandex.com", "baidu.com",
  "openai.com", "chatgpt.com", "anthropic.com", "claude.ai", "claude.com", "perplexity.ai", "mistral.ai", "copilot.microsoft.com", "googleusercontent.com",
];
const estMoteur = (domaine: string): boolean => /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(domaine) || MOTEURS_DE_RECHERCHE.some((reference) => appartientA(domaine, reference));

/**
 * Mesure une cible à la dernière manche, et lui donne sa forme complète. `neuve` : la cible vient d'être choisie et doit s'y
 * trouver. Une mission reprise peut repartir d'une source que plus aucune réponse ne cite.
 */
export async function mesurerDepart(db: D1Database, clientId: string, cible: Cible, neuve: boolean): Promise<{ cible: Cible; depart: MesureMission } | null> {
  const [dernieres, marques, controles] = await db.batch([DERNIERE_MANCHE, MARQUES, ACCES].map((sql) => db.prepare(sql).bind(clientId)));
  const derniere = versDerniere(dernieres!.results[0]);
  if (!derniere) throw new Refus(409, "sans_releve", "Il faut un premier relevé fini pour mesurer un départ.");
  const cliente = (marques!.results as LigneMarque[]).find((m) => m.est_client === 1);
  let depart: MesureMission;
  if (cible.genre === "acces") {
    const controle = versControle((controles!.results[0] as { contenu: string } | undefined)?.contenu, JSON.parse(cliente?.domaines ?? "[]") as string[]);
    if (!controle || controle.regles.length === 0) throw new Refus(409, "sans_controle", "Vérifiez d'abord ce que le site laisse lire, dans l'onglet Accès des IA.");
    cible = { ...cible, domaine: controle.domaine };
    depart = mesurerAcces(controle, cible.moteur!);
  } else if (cible.genre === "question") {
    const { cases, manche } = derniere;
    depart = mesurerQuestion(cases.filter((c) => c.question === cible.question_id && c.n > 0).map((c) => ({ ...c, menee: lettreDe(c) === "t" })), { n: somme(cases, (c) => c.n), nomme: somme(cases, (c) => c.nomme) }, manche);
    if (neuve && depart.n === 0) throw new Refus(409, "sans_releve", "Cette question n'a pas encore de relevé fini pour mesurer un départ.");
  } else {
    const fenetre = fenetreDe(derniere);
    const citation = (await lireCitations(db, clientId, [fenetre], [cible]))(fenetre.releve, cible);
    // Une page doit appartenir au client, et un site à personne que l'on suive.
    if (neuve && (!citation || (cible.genre === "page" ? citation.marque !== cliente?.id : citation.marque !== null || estMoteur(cible.domaine!)))) return null;
    depart = versMesure(citation, fenetre);
  }
  const [fait, sur] = depart.cases ?? [depart.k, depart.n];
  if (sur > 0 && fait === sur) throw new Refus(409, "deja_gagne", "Il n'y a plus rien à gagner ici : la dernière mesure est déjà au maximum.");
  return { cible, depart };
}

// Pistes

const PISTES_MAX = 30;
/** Les questions passent toutes : le plateau mène à celle de la case choisie. Un site en suit cent au plus. */
const QUESTIONS_MAX = 100;
/** Sites, marques : au-delà de trois, la piste ne se lit plus d'un coup d'œil. */
const CITES_MAX = 3;

/**
 * Les missions que la dernière manche suggère : questions à reprendre, sites où figurer, pages à faire citer, robots à
 * laisser entrer. Une réponse est perdue quand elle nomme un concurrent suivi sans nommer le client.
 */
export async function calculerPistes(db: D1Database, clientId: string): Promise<Piste[]> {
  const [dernieres, lignesMarques, lignesQuestions, controles] = await db.batch([
    db.prepare(DERNIERE_MANCHE).bind(clientId), db.prepare(MARQUES).bind(clientId), db.prepare(QUESTIONS).bind(clientId, null), db.prepare(ACCES).bind(clientId),
  ]);
  const derniere = versDerniere(dernieres!.results[0]);
  if (!derniere) return [];
  const marques = lignesMarques!.results as LigneMarque[];
  const cliente = marques.find((m) => m.est_client === 1);
  const noms = new Map(marques.filter((m) => m.est_client === 0).map((m) => [m.id, m.nom]));
  // Une question qui n'est plus posée n'est plus une piste.
  const questions = (lignesQuestions!.results as LigneQuestion[]).filter((q) => q.active === 1);
  const cases = derniere.cases.filter((c) => questions.some((q) => q.id === c.question));
  const aPrendre = cases.filter((c) => !estAcquise(c));

  const LUES = `WITH lues AS MATERIALIZED (SELECT p.id, p.question_id, p.moteur, p.nomme, p.recherche, p.sources, p.mentions, instr(?3, p.question_id || p.moteur) > 0 AS a_prendre,
      p.nomme = 0 AND p.mentions <> '[]' AND EXISTS (SELECT 1 FROM json_each(p.mentions) x CROSS JOIN marques b ON b.id = json_extract(x.value, '$.m') WHERE b.client_id = ?1) AS perdue
    FROM ${REPONSES_DES_MANCHES})`;
  const TIERS = "p.recherche = 1 AND json_extract(s.value, '$.c') = 1 AND json_extract(s.value, '$.d') <> '' AND json_extract(s.value, '$.m') IS NULL";
  const lier = (sql: string, ...plus: unknown[]): D1PreparedStatement => db.prepare(`${LUES} ${sql}`).bind(clientId, JSON.stringify([fenetreDe(derniere)]), aPrendre.map(cleCase).join(" "), ...plus);
  const [rivales, sites, rivalesDesSites, pages] = await db.batch([
    lier("SELECT p.question_id AS cle, json_extract(m.value, '$.m') AS id, COUNT(*) AS n FROM lues p, json_each(p.mentions) m WHERE p.perdue GROUP BY 1, 2"),
    // Les sources sont ce qu'il y a de plus long à déplier : une seule fois pour les sites à viser et pour ceux de chaque question.
    lier(
      `, groupes AS MATERIALIZED (SELECT json_extract(s.value, '$.d') AS domaine, p.question_id AS question, p.moteur, p.a_prendre, COUNT(DISTINCT p.id) AS n, COUNT(DISTINCT CASE WHEN p.nomme = 1 THEN p.id END) AS k, COUNT(DISTINCT CASE WHEN p.perdue THEN p.id END) AS perdues
         FROM lues p, json_each(p.sources) s WHERE ${TIERS} GROUP BY 1, 2, 3)
       SELECT * FROM (SELECT NULL AS question, domaine, SUM(n) AS n, SUM(k) AS k, SUM(perdues) AS perdues, SUM(a_prendre) AS enjeu, group_concat(DISTINCT CASE WHEN a_prendre THEN moteur END) AS moteurs
         FROM groupes GROUP BY domaine HAVING SUM(perdues) > 0 AND SUM(a_prendre) > 0 ORDER BY enjeu DESC, perdues DESC, domaine LIMIT ${3 * PISTES_MAX})
       UNION ALL SELECT question, domaine, n, 0, 0, 0, NULL FROM (SELECT question, domaine, SUM(n) AS n, ROW_NUMBER() OVER (PARTITION BY question ORDER BY SUM(n) DESC, domaine) AS place FROM groupes GROUP BY question, domaine) WHERE place <= 8`),
    lier(
      `SELECT json_extract(s.value, '$.d') AS cle, json_extract(m.value, '$.m') AS id, COUNT(DISTINCT p.id) AS n
       FROM lues p, json_each(p.sources) s, json_each(p.mentions) m WHERE p.perdue AND ${TIERS} GROUP BY 1, 2 ORDER BY n DESC, id LIMIT 600`),
    lier(
      `SELECT json_extract(s.value, '$.u') AS url, MAX(json_extract(s.value, '$.t')) AS titre, COUNT(DISTINCT p.id) AS n, COUNT(DISTINCT CASE WHEN json_extract(s.value, '$.c') = 1 THEN p.id END) AS k,
         COUNT(DISTINCT CASE WHEN p.a_prendre AND json_extract(s.value, '$.c') = 0 THEN p.question_id || p.moteur END) AS enjeu, group_concat(DISTINCT CASE WHEN p.a_prendre AND json_extract(s.value, '$.c') = 0 THEN p.moteur END) AS moteurs
       FROM lues p, json_each(p.sources) s WHERE p.recherche = 1 AND instr(p.sources, ?4) > 0 AND json_extract(s.value, '$.m') = ?4 GROUP BY 1 HAVING enjeu > 0 ORDER BY enjeu DESC, n DESC, url LIMIT ${PISTES_MAX}`, cliente?.id ?? ""),
  ]);
  type LigneSite = { question: string | null; domaine: string; n: number; k: number; perdues: number; enjeu: number; moteurs: string | null };
  const cites = Map.groupBy(sites!.results as LigneSite[], (l) => l.question);

  // Un concurrent déclaré sans son site reste reconnaissable à son nom : "atelier-corveon.example" est à l'Atelier Corvéon.
  const propres = marques.map((m) => motsPropres(m.nom)).filter((mots) => mots.length > 0);
  const estAccessible = (domaine: string): boolean => !estMoteur(domaine) && !propres.some((mots) => mots.every((mot) => domaine.replaceAll("-", "").includes(mot)));
  type Cle = { cle: string; id: string; n: number };
  const parCle = (lot: D1Result | undefined): Map<string, Cle[]> => Map.groupBy(lot!.results as Cle[], (l) => l.cle);
  const [surQuestions, surSites] = [parCle(rivales), parCle(rivalesDesSites)];
  /** Les plus nommées d'abord, et à égalité dans l'ordre de la fiche. */
  const nommer = (lignes: Cle[] = []): Piste["marques"] => [...noms].flatMap(([id, nom]) => lignes.filter((l) => l.id === id).map(({ n }) => ({ id, nom, n }))).sort((a, b) => b.n - a.n).slice(0, CITES_MAX);
  const ranger = (moteurs: string | null): MoteurId[] => MOTEURS.filter((m) => (moteurs ?? "").split(",").includes(m));
  const VIDE = { question: null, domaine: null, url: null, titrePage: null, marques: [], sites: [], robots: [] };
  type Pesee = Piste & { poids: number };

  const desQuestions = questions.flatMap((q): Pesee[] => {
    const siennes = cases.filter((c) => c.question === q.id);
    const libres = siennes.filter((c) => aPrendre.includes(c));
    // Une case gagnée à la dernière manche attend sa confirmation, pas un travail de plus.
    if (libres.every((c) => lettreDe(c) === "t")) return [];
    return [{
      ...VIDE, cle: `question:${q.id}`, genre: "question", enjeu: libres.length, moteurs: MOTEURS.filter((m) => libres.some((c) => c.moteur === m)), question: { id: q.id, texte: q.texte },
      k: somme(siennes, (c) => c.nomme), n: somme(siennes, (c) => c.n), marques: nommer(surQuestions.get(q.id)),
      sites: (cites.get(q.id) ?? []).filter((l) => estAccessible(l.domaine)).sort((a, b) => b.n - a.n).slice(0, CITES_MAX).map(({ domaine, n }) => ({ domaine, n })),
      poids: somme(libres, (c) => c.rival?.n ?? 0),
    }];
  });
  const desSites = (cites.get(null) ?? []).filter((l) => estAccessible(l.domaine)).map((l): Pesee => ({
    ...VIDE, cle: `site:${l.domaine}`, genre: "site", enjeu: l.enjeu, moteurs: ranger(l.moteurs), domaine: l.domaine, k: l.k, n: l.n, marques: nommer(surSites.get(l.domaine)), poids: l.perdues,
  }));
  const desPages = (pages!.results as Array<{ url: string; titre: string | null; n: number; k: number; enjeu: number; moteurs: string | null }>).map((l): Pesee => ({
    ...VIDE, cle: `page:${l.url}`, genre: "page", enjeu: l.enjeu, moteurs: ranger(l.moteurs), url: l.url, titrePage: l.titre || null, k: l.k, n: l.n, poids: l.n - l.k,
  }));
  const controle = versControle((controles!.results[0] as { contenu: string } | undefined)?.contenu, JSON.parse(cliente?.domaines ?? "[]") as string[]);
  const desAcces = controle?.robots !== "lu" ? [] : MOTEURS.flatMap((moteur): Pesee[] => {
    const robots = robotsDeReponse(moteur).filter((robot) => controle.regles.some((r) => r.robot === robot && !r.permis));
    const { k, n } = mesurerAcces(controle, moteur);
    return robots.length === 0 ? [] : [{ ...VIDE, cle: `acces:${moteur}`, genre: "acces", enjeu: aPrendre.filter((c) => c.moteur === moteur).length, moteurs: [moteur], k, n, robots, poids: 0 }];
  });
  // À enjeu égal, ce qui débloque le reste passe devant, puis la question elle-même.
  return [desAcces, desQuestions, desSites, desPages].flatMap((pistes) => pistes.sort((a, b) => b.enjeu - a.enjeu || b.poids - a.poids).slice(0, pistes === desQuestions ? QUESTIONS_MAX : PISTES_MAX))
    .sort((a, b) => b.enjeu - a.enjeu).map(({ poids: _, ...piste }) => piste);
}
