// Arbitre les manches d'un site : qui tient chaque case après chaque relevé, ce que cela fait gagner, et où en sont ses
// missions. Tout se fait avec les réponses déjà en base : aucun appel payant.

import { MANCHES_GARDEES } from "../commun/jeu.ts";
import type { LigneMarque } from "./analyse.ts";
import { choisirManches, dresser, lireManches, versControle, type ReleveFini } from "./manches.ts";
import { COLONNES_MISSION, mesurerMissions, OUVERTE, type LigneMission } from "./missions.ts";
import { chercherTrophees, clef, DEMENTI } from "./trophees.ts";

/** À joindre à toute écriture qui change ce que l'arbitrage lit. `version_donnees` doit augmenter en même temps. */
export const DEMANDER_ARBITRAGE = "a_arbitrer = 1, essais_arbitrage = 0";

/** Un arbitrage qui échoue relit des milliers de lignes pour rien : après trois essais, le site attend une donnée nouvelle ou le ménage de la nuit. */
const ESSAIS_MAX = 3;
/** Relevé en cours, réponses à relire, noms à trier ou réponse encore en route : le résultat changerait dans la minute. */
const OCCUPE = `(a_relire = 1 OR a_trier = 1 OR EXISTS (SELECT 1 FROM releves r WHERE r.client_id = clients.id AND r.statut = 'encours')
  OR EXISTS (SELECT 1 FROM taches t WHERE t.statut = 'encours' AND t.client_id = clients.id))`;

/** Un site prêt à être arbitré. L'essai se compte avant de commencer : une invocation coupée net ne pourrait plus le noter. */
export async function choisirArbitrage(db: D1Database): Promise<string[]> {
  const client = await db.prepare(
    `UPDATE clients SET essais_arbitrage = essais_arbitrage + 1
     WHERE id = (SELECT id FROM clients WHERE a_arbitrer = 1 AND essais_arbitrage < ${ESSAIS_MAX} AND NOT ${OCCUPE} ORDER BY random() LIMIT 1) RETURNING id`,
  ).first<{ id: string }>();
  return client ? [client.id] : [];
}

/**
 * Relit les manches d'un site et réécrit tout ce qui s'en déduit. Deux arbitrages de suite donnent les mêmes tables.
 * Chaque écriture vérifie que rien n'a changé depuis la lecture : sinon elle s'abstient, et le site reste dans la file.
 */
export async function arbitrer(db: D1Database, clientId: string): Promise<void> {
  const lier = (sql: string): D1PreparedStatement => db.prepare(sql).bind(clientId);
  const [etats, releves, marques, questions, gardees, trophees, missions] = await db.batch([
    lier(`SELECT version_donnees AS version, version_marques, ${OCCUPE} AS occupe, (SELECT contenu FROM acces_robots WHERE client_id = clients.id) AS acces FROM clients WHERE id = ?1`),
    lier("SELECT id, cree_le, recues, prevues FROM releves WHERE client_id = ?1 AND statut <> 'encours' AND recues > 0 ORDER BY cree_le DESC LIMIT 200"),
    lier("SELECT * FROM marques WHERE client_id = ?1 ORDER BY cree_le, id"),
    lier("SELECT id, theme FROM questions WHERE client_id = ?1"),
    lier("SELECT COALESCE(MAX(date), 0) AS date FROM manches WHERE client_id = ?1"),
    lier(`SELECT t.id, t.genre, t.sujet, t.sujet_id, COALESCE(${DEMENTI}, 0) AS dementi FROM trophees t LEFT JOIN reponses p ON p.id = t.reponse_id WHERE t.client_id = ?1`),
    lier(`SELECT ${COLONNES_MISSION} FROM missions m WHERE m.client_id = ?1 AND ${OUVERTE}`),
  ]);
  const etat = etats!.results[0] as { version: number; version_marques: number; occupe: number; acces: string | null } | undefined;
  if (!etat || etat.occupe) return;
  const suivies = marques!.results as LigneMarque[];
  const concurrents = suivies.filter((m) => m.est_client === 0).map(({ id, nom }) => ({ id, nom }));
  const controle = versControle(etat.acces, JSON.parse(suivies.find((m) => m.est_client === 1)?.domaines ?? "[]") as string[]);

  const finis = releves!.results as ReleveFini[];
  const { fenetres, complet } = choisirManches(finis);
  const relecture = await lireManches(db, clientId, fenetres, concurrents.map((c) => c.id), etat.version_marques);
  // Une histoire qui commence en cours de route a besoin de deux manches cachées : la première montrée n'aurait aucune case
  // acquise, et la suivante semblerait les prendre toutes. Les manches écartées en tiennent lieu.
  const lues = relecture.manches.length;
  const debut = Math.max(0, lues - MANCHES_GARDEES, complet ? 0 : Math.min(2, lues - 2) - relecture.ecartees);
  const montrees = dresser(relecture, debut, concurrents.map((c) => c.id));
  // Un réglage de la fiche ne fait rien gagner à lui seul : il faut un relevé que l'arbitrage n'avait pas encore vu.
  const connue = (gardees!.results[0] as { date: number }).date;
  const nouvelles = montrees.map((m) => m.manche).filter((m) => m.date > connue);

  const connus = trophees!.results as Array<{ id: string; genre: string; sujet: string; sujet_id: string; dementi: number }>;
  const dementis = connus.filter((t) => t.dementi === 1).map((t) => t.id);
  const gains = await chercherTrophees(db, clientId, {
    relecture, nouvelles, concurrents, controle, complet: complet && relecture.ecartees === 0, questions: questions!.results as Array<{ id: string; theme: string | null }>,
    // Par identifiant et par nom : ni renommer un concurrent ni le retirer puis le remettre ne le fait dépasser deux fois.
    gagnes: new Set(connus.filter((t) => t.dementi === 0).flatMap((t) => [`${t.genre} ${t.sujet_id}`, `${t.genre} ${clef(t.sujet)}`])),
  });
  const suites = await mesurerMissions(db, clientId, {
    missions: missions!.results as LigneMission[], relecture, controle, version: etat.version_marques, dates: new Map(finis.map((r) => [r.id, r.cree_le])),
  });

  const INTACT = "(SELECT version_donnees FROM clients WHERE id = ?1) = ?2";
  const ecrire = (sql: string, ...valeurs: unknown[]): D1PreparedStatement => db.prepare(sql).bind(clientId, etat.version, ...valeurs);
  const champ = (nom: string): string => `json_extract(j.value, '$.${nom}')`;
  await db.batch([
    ecrire(`DELETE FROM manches WHERE client_id = ?1 AND ${INTACT}`),
    ecrire(
      `INSERT INTO manches (releve_id, client_id, date, bilan, par_moteur, cases)
       SELECT ${champ("manche.releve")}, ?1, ${champ("manche.date")}, ${champ("manche")}, ${champ("parMoteur")}, ${champ("cases")} FROM json_each(?3) j WHERE ${INTACT}`, JSON.stringify(montrees)),
    ...(dementis.length === 0 ? [] : [ecrire(`DELETE FROM trophees WHERE client_id = ?1 AND ${INTACT} AND id IN (SELECT value FROM json_each(?3))`, JSON.stringify(dementis))]),
    ...(gains.length === 0 ? [] : [ecrire(
      `INSERT OR IGNORE INTO trophees (id, client_id, genre, sujet, sujet_id, gagne_le, releve_id, reponse_id, preuve)
       SELECT ${champ("id")}, ?1, ${champ("genre")}, ${champ("sujet")}, ${champ("sujetId")}, ${champ("gagne")}, ${champ("releve")}, ${champ("reponse")}, ${champ("preuve")}
       FROM json_each(?3) j WHERE ${INTACT}`, JSON.stringify(gains))]),
    // Une mission reprise ou abandonnée pendant l'arbitrage garde ce que la personne vient de décider.
    ...(suites.length === 0 ? [] : [ecrire(
      `UPDATE missions SET statut = ${champ("statut")}, clos_le = ${champ("clos")}, depart = ${champ("depart")}, lecture = ${champ("lecture")}, mesures = ${champ("mesures")}
       FROM json_each(?3) j WHERE missions.id = ${champ("id")} AND missions.client_id = ?1 AND missions.statut = ${champ("avant")} AND missions.fait_le IS ${champ("fait")} AND ${INTACT}`,
      JSON.stringify(suites))]),
    ecrire(
      `INSERT OR IGNORE INTO trophees (id, client_id, genre, sujet, gagne_le, releve_id)
       SELECT lower(hex(randomblob(16))), ?1, 'mission', titre, clos_le, (SELECT r.id FROM releves r WHERE r.id = json_extract(mesures, '$[#-1].releve'))
       FROM missions WHERE client_id = ?1 AND statut = 'gagnee' AND ${INTACT} ORDER BY clos_le LIMIT 1`),
    ...(nouvelles.length === 0 ? [] : [ecrire(
      `UPDATE objectifs SET atteint_le = (SELECT MIN(${champ("date")}) FROM json_each(?3) j WHERE ${champ("tenues")} >= objectifs.cible) WHERE client_id = ?1 AND atteint_le IS NULL AND ${INTACT}`,
      JSON.stringify(nouvelles))]),
    // Une donnée arrivée pendant l'arbitrage n'a pas été vue : le site reste alors dans la file. Sinon, les vues calculées
    // sur la manche d'avant sont périmées.
    ecrire("UPDATE clients SET a_arbitrer = version_donnees <> ?2, essais_arbitrage = 0, version_donnees = version_donnees + (version_donnees = ?2) WHERE id = ?1"),
  ]);
}
