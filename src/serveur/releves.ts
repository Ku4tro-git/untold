// Un relevé pose chaque question active à chaque moteur, une fois ou plus. Les questions attendent
// dans une file en base ; un passage par minute en traite quelques-unes, dans la limite du plafond.

import { moisDe, prochainReleve, type Frequence } from "../commun/calendrier.ts";
import { coutDe, MOTEURS, profilDe, type MoteurId, type ReglageMoteur } from "../commun/moteurs.ts";
import { analyser, versConnu, versMarque, type LigneGeo, type LigneMarque } from "./analyse.ts";
import type { Env } from "./env.ts";
import { ErreurMoteur, type Lecture, type SourceBrute, type Usage } from "./moteurs/commun.ts";
import { cleDe, interroger, verifierCle } from "./moteurs/index.ts";
import { DEMANDER_ARBITRAGE } from "./jeu.ts";
import { Refus } from "./refus.ts";
import { chargerReglages, estimations, lireReglages, requeteReglages, type Reglages } from "./reglages.ts";
import { identifiant } from "./securite/jetons.ts";

const MINUTE = 60_000;
const BAIL = 6 * MINUTE;
const ESSAIS_MAX = 5;
/** Un échec facturé n'est retenté qu'une fois, comme une question perdue en route. */
const ESSAIS_FACTURES = 2;
/** Une file qui n'a pas avancé en deux jours n'a plus de sens : le relevé est clos. */
const AGE_MAX = 48 * 60 * MINUTE;

export type Tache = {
  id: string; releve_id: string; client_id: string; question_id: string; moteur: MoteurId; essais: number; reserve_micro: number;
  /** Code de l'échec précédent, s'il y en a eu un. */
  erreur: string | null;
};

/** Un relevé arrêté ne remet plus rien dans la file : ses questions y resteraient, et bloqueraient celles des autres clients. */
const SUITE_DANS_LA_FILE = "CASE WHEN EXISTS (SELECT 1 FROM releves r WHERE r.id = taches.releve_id AND r.statut = 'encours') THEN 'attente' ELSE 'echec' END";

export const tailleMax = (env: Env): number => (Number(env.TAILLE_BASE_MO) || 500) * 1e6;
/** Passé ce seuil, une réponse payée risquerait de ne pas pouvoir être gardée : plus rien ne part. */
export const basePleine = (env: Env, octets: number): boolean => octets > 0.96 * tailleMax(env);

// Lancement

export async function lancerReleve(env: Env, clientId: string, origine: "planifie" | "manuel", maintenant: number): Promise<{ id: string; prevues: number }> {
  const db = env.DB;
  const [clients, compte, depense, reglages] = await db.batch([
    db.prepare("SELECT moteurs, repetitions, plafond_micro FROM clients WHERE id = ?1").bind(clientId),
    db.prepare("SELECT COUNT(*) AS n FROM questions WHERE client_id = ?1 AND active = 1").bind(clientId),
    db.prepare("SELECT COALESCE(SUM(cout_micro), 0) AS total, COALESCE(SUM(cout_micro) FILTER (WHERE client_id = ?2), 0) AS client FROM depenses WHERE mois = ?1").bind(moisDe(maintenant), clientId),
    requeteReglages(db),
  ]);
  const client = clients!.results[0] as { moteurs: string; repetitions: number; plafond_micro: number | null } | undefined;
  if (!client) throw new Refus(404, "introuvable", "Ce client n'existe pas.");
  const questions = (compte!.results[0] as { n: number }).n;
  if (questions === 0) throw new Refus(409, "sans_question", "Ajoutez au moins une question avant de lancer un relevé.");
  const moteurs = (JSON.parse(client.moteurs) as MoteurId[]).filter((moteur) => cleDe(env, moteur));
  if (moteurs.length === 0) throw new Refus(409, "sans_cle", "Aucune clé API n'est enregistrée pour les moteurs de ce client.");
  const { total, client: duClient } = depense!.results[0] as { total: number; client: number };
  if (basePleine(env, depense!.meta.size_after)) throw new Refus(409, "base_pleine", "La base est presque pleine. Raccourcissez la conservation des textes dans Réglages.");
  const { plafond } = lireReglages((reglages!.results[0] as { valeur: string } | undefined)?.valeur);
  if (total >= plafond * 1e6 || (client.plafond_micro !== null && duClient >= client.plafond_micro)) {
    throw new Refus(409, "plafond", "Le plafond de dépense du mois est atteint.");
  }
  const id = identifiant();
  const prevues = questions * moteurs.length * client.repetitions;
  try {
    await db.batch([
      db.prepare("INSERT INTO releves (id, client_id, origine, prevues, cree_le) VALUES (?1, ?2, ?3, ?4, ?5)").bind(id, clientId, origine, prevues, maintenant),
      // Une première fois toutes les questions, puis une deuxième : un relevé coupé les couvre quand même toutes.
      db.prepare(
        `INSERT INTO taches (id, releve_id, client_id, question_id, moteur, pas_avant)
         SELECT lower(hex(randomblob(16))), ?1, ?2, q.id, m.value, ?3
         FROM json_each(?5) AS r, questions AS q, json_each(?4) AS m
         WHERE q.client_id = ?2 AND q.active = 1 ORDER BY r.value, q.cree_le, q.id, m.key`,
      ).bind(id, clientId, maintenant, JSON.stringify(moteurs), JSON.stringify(Array.from({ length: client.repetitions }, (_, i) => i))),
    ]);
  } catch (erreur) {
    if (/UNIQUE/i.test(String(erreur))) throw new Refus(409, "deja_en_cours", "Un relevé est déjà en cours pour ce client.");
    throw erreur;
  }
  return { id, prevues };
}

/** Trois instructions quel que soit le nombre de relevés : l'offre gratuite en admet cinquante par passage. */
export async function interrompre(db: D1Database, releves: string[], motif: "plafond" | "annule" | "expire" | "base_pleine", maintenant: number): Promise<void> {
  if (releves.length === 0) return;
  const ids = JSON.stringify(releves);
  await db.batch([
    db.prepare("DELETE FROM taches WHERE releve_id IN (SELECT value FROM json_each(?1)) AND statut = 'attente'").bind(ids),
    db.prepare("UPDATE releves SET statut = 'interrompu', motif = ?2, termine_le = ?3 WHERE id IN (SELECT value FROM json_each(?1)) AND statut = 'encours'")
      .bind(ids, motif, maintenant),
    db.prepare(
      `UPDATE clients SET version_donnees = version_donnees + 1, a_trier = 1, ${DEMANDER_ARBITRAGE}
       WHERE id IN (SELECT client_id FROM releves WHERE id IN (SELECT value FROM json_each(?1)))`,
    ).bind(ids),
  ]);
}

type Planifie = { id: string; prochain_releve: number; frequence: Frequence; jour: number; heure: number; fuseau: string };

/** Lance les relevés dont l'heure est venue et fixe la date suivante. */
export async function programmer(env: Env, maintenant: number): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT id, prochain_releve, frequence, jour, heure, fuseau FROM clients
     WHERE prochain_releve IS NOT NULL AND prochain_releve <= ?1 AND statut = 'actif' ORDER BY prochain_releve LIMIT 2`,
  ).bind(maintenant).all<Planifie>();
  for (const client of results) {
    // La mise à jour conditionnelle réserve ce créneau : deux passages simultanés n'en lancent qu'un.
    const { meta } = await env.DB.prepare("UPDATE clients SET prochain_releve = ?1 WHERE id = ?2 AND prochain_releve = ?3")
      .bind(prochainReleve(client, maintenant), client.id, client.prochain_releve).run();
    if (meta.changes !== 1) continue;
    try {
      await lancerReleve(env, client.id, "planifie", maintenant);
    } catch (erreur) {
      if (!(erreur instanceof Refus)) throw erreur;
      // Un relevé prévu qui n'a pas pu partir laisse une trace visible dans l'interface.
      if (erreur.code !== "deja_en_cours") {
        await env.DB.prepare(
          `INSERT INTO releves (id, client_id, origine, statut, motif, prevues, cree_le, termine_le)
           VALUES (?1, ?2, 'planifie', 'interrompu', ?3, 0, ?4, ?4)`,
        ).bind(identifiant(), client.id, erreur.code, maintenant).run();
      }
    }
  }
}

// Réservation

/**
 * Prend quelques questions dans la file. Une seule instruction SQL vérifie le plafond et réserve le
 * coût estimé : deux passages simultanés ne peuvent pas dépasser le budget chacun de leur côté.
 */
export async function reserver(env: Env, reglages: Reglages, maintenant: number, parMoteur: number): Promise<Tache[]> {
  const db = env.DB;
  const { reserve: prevu } = await estimations(db, reglages, maintenant);
  const mois = moisDe(maintenant);
  const { results: attendus } = await db.prepare("SELECT DISTINCT moteur FROM taches WHERE statut = 'attente' AND pas_avant <= ?1").bind(maintenant).all<{ moteur: MoteurId }>();
  if (attendus.length === 0) return [];
  const somme = attendus.reduce((total, { moteur }) => total + prevu[moteur], 0);

  // Plafond propre à un client : ses relevés s'arrêtent, ceux des autres continuent.
  const { results: arretes } = await db.prepare(
    `SELECT r.id FROM releves r JOIN clients c ON c.id = r.client_id
     WHERE r.statut = 'encours' AND c.plafond_micro IS NOT NULL
       AND EXISTS (SELECT 1 FROM taches t WHERE t.releve_id = r.id AND t.statut = 'attente')
       AND (SELECT COALESCE(SUM(cout_micro), 0) FROM depenses WHERE mois = ?1 AND client_id = c.id)
         + (SELECT COALESCE(SUM(reserve_micro), 0) FROM taches WHERE releve_id = r.id AND statut = 'encours')
         + (SELECT SUM(json_extract(?2, '$.' || m.moteur)) FROM (SELECT DISTINCT moteur FROM taches WHERE releve_id = r.id AND statut = 'attente') m) > c.plafond_micro`,
  ).bind(mois, JSON.stringify(prevu)).all<{ id: string }>();
  await interrompre(db, arretes.map((r) => r.id), "plafond", maintenant);

  const file = (moteur: string): string =>
    `SELECT id FROM (SELECT id FROM taches WHERE statut = 'attente' AND moteur = '${moteur}' AND pas_avant <= ?3 ORDER BY pas_avant LIMIT ?4)`;
  for (const lot of parMoteur > 1 ? [parMoteur, 1] : [1]) {
    const { results } = await db.prepare(
      `UPDATE taches SET statut = 'encours', essais = essais + 1, bail_jusqua = ?1, reserve_micro = json_extract(?2, '$.' || moteur)
       WHERE id IN (${MOTEURS.map(file).join(" UNION ALL ")})
         AND (SELECT COALESCE(SUM(cout_micro), 0) FROM depenses WHERE mois = ?5)
           + (SELECT COALESCE(SUM(reserve_micro), 0) FROM taches WHERE statut = 'encours')
           + ?6 <= ?7
       RETURNING id, releve_id, client_id, question_id, moteur, essais, reserve_micro, erreur`,
    ).bind(maintenant + BAIL, JSON.stringify(prevu), maintenant, lot, mois, somme * lot, Math.round(reglages.plafond * 1e6)).all<Tache>();
    if (results.length > 0) return respecterPlafonds(db, results, mois);
  }

  // Rien n'a été pris alors que des questions attendent : le plafond général est atteint.
  const { results: bloques } = await db.prepare(
    `SELECT DISTINCT releve_id AS id FROM taches WHERE statut = 'attente' AND pas_avant <= ?1
     AND NOT EXISTS (SELECT 1 FROM taches WHERE statut = 'encours')`,
  ).bind(maintenant).all<{ id: string }>();
  await interrompre(db, bloques.map((r) => r.id), "plafond", maintenant);
  return [];
}

/** Rend à la file les questions qui feraient dépasser à un client son propre plafond. */
async function respecterPlafonds(db: D1Database, taches: Tache[], mois: string): Promise<Tache[]> {
  const { results } = await db.prepare(
    `SELECT c.id, c.plafond_micro AS plafond,
       (SELECT COALESCE(SUM(cout_micro), 0) FROM depenses WHERE mois = ?2 AND client_id = c.id)
       + (SELECT COALESCE(SUM(reserve_micro), 0) FROM taches WHERE statut = 'encours' AND client_id = c.id) AS engage
     FROM clients c WHERE c.plafond_micro IS NOT NULL AND c.id IN (SELECT value FROM json_each(?1))`,
  ).bind(JSON.stringify([...new Set(taches.map((t) => t.client_id))]), mois).all<{ id: string; plafond: number; engage: number }>();
  const rendues = new Set<string>();
  for (const { id, plafond, engage } of results) {
    let exces = engage - plafond;
    for (const tache of taches) {
      if (exces <= 0) break;
      if (tache.client_id !== id) continue;
      rendues.add(tache.id);
      exces -= tache.reserve_micro;
    }
  }
  if (rendues.size === 0) return taches;
  await db.prepare(
    `UPDATE taches SET statut = ${SUITE_DANS_LA_FILE}, essais = essais - 1, bail_jusqua = NULL, reserve_micro = 0
     WHERE id IN (SELECT value FROM json_each(?1)) AND statut = 'encours'`,
  ).bind(JSON.stringify([...rendues])).run();
  return taches.filter((tache) => !rendues.has(tache.id));
}

// Traitement

const depense = (db: D1Database, mois: string, tache: Tache, reglage: ReglageMoteur, cout: number, usage: Usage | null): D1PreparedStatement =>
  db.prepare(
    `INSERT INTO depenses (mois, client_id, moteur, profil, appels, recherches, jetons_entree, jetons_sortie, cout_micro, cout_max_micro)
     VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?7, ?8, ?8)
     ON CONFLICT (mois, client_id, moteur, profil) DO UPDATE SET appels = appels + 1, recherches = recherches + ?5,
       jetons_entree = jetons_entree + ?6, jetons_sortie = jetons_sortie + ?7, cout_micro = cout_micro + ?8, cout_max_micro = MAX(cout_max_micro, ?8)`,
  ).bind(mois, tache.client_id, tache.moteur, profilDe(reglage), usage?.recherches ?? 0, usage?.jetonsEntree ?? 0, usage?.jetonsSortie ?? 0, cout);

/** Coût d'un appel. Quand le fournisseur n'a rien déclaré, le montant réservé fait foi. */
const coutReel = (reglage: ReglageMoteur, usage: Usage | null, dejaFaites: number, tache: Tache): number =>
  usage && usage.jetonsEntree + usage.jetonsSortie > 0
    ? coutDe(reglage, { entree: usage.jetonsEntree, sortie: usage.jetonsSortie, recherches: usage.recherches }, dejaFaites)
    : tache.reserve_micro;

/** Concurrents GEO déjà retenus : l'analyse les cherche dans tout le texte, en gras ou non. */
export const NOMS_CONNUS = "SELECT cle, nom, ecarte FROM concurrents_geo WHERE client_id = ?1";

type ContexteTache = {
  texte: string; pays: string; ville: string | null; region: string | null; fuseau: string; version_marques: number; releve: string;
};

export async function traiter(env: Env, tache: Tache): Promise<void> {
  const db = env.DB;
  const mois = moisDe(Date.now());
  const [contextes, marques, reglagesLus, deja, connus] = await db.batch([
    db.prepare(
      `SELECT q.texte, c.pays, c.ville, c.region, c.fuseau, c.version_marques, r.statut AS releve
       FROM questions q JOIN clients c ON c.id = q.client_id JOIN releves r ON r.id = ?3
       WHERE q.id = ?1 AND q.client_id = ?2`,
    ).bind(tache.question_id, tache.client_id, tache.releve_id),
    db.prepare("SELECT * FROM marques WHERE client_id = ?1").bind(tache.client_id),
    requeteReglages(db),
    db.prepare("SELECT COALESCE(SUM(recherches), 0) AS n FROM depenses WHERE mois = ?1 AND moteur = ?2").bind(mois, tache.moteur),
    db.prepare(NOMS_CONNUS).bind(tache.client_id),
  ]);
  const contexte = contextes!.results[0] as ContexteTache | undefined;
  if (!contexte) return;
  if (contexte.releve !== "encours") {
    // Arrêté entre la réservation et maintenant : l'appel payant ne part pas.
    await db.prepare("DELETE FROM taches WHERE id = ?1").bind(tache.id).run();
    return;
  }
  const reglage = lireReglages((reglagesLus!.results[0] as { valeur: string } | undefined)?.valeur).moteurs[tache.moteur];
  const recherchesFaites = (deja!.results[0] as { n: number }).n;
  const cle = cleDe(env, tache.moteur);
  let lecture: Lecture;
  try {
    if (!cle) throw new ErreurMoteur("cle_refusee", "Clé absente");
    lecture = await interroger(tache.moteur, { question: contexte.texte, lieu: contexte, reglage, cle });
  } catch (erreur) {
    if (!(erreur instanceof ErreurMoteur)) throw erreur;
    // Un refus isolé n'arrête pas ce moteur pour tous les clients : la même question repart en tête au passage
    // suivant, et le même refus deux fois de suite l'arrête. Une clé révoquée se reconnaît tout de suite, par un appel gratuit.
    const passager = erreur.suite === "arreter" && tache.erreur !== erreur.code && tache.essais < ESSAIS_MAX
      && !(erreur.code === "cle_refusee" && (cle === null || (await verifierCle(tache.moteur, cle)).code === "cle_refusee"));
    const frais = erreur.facturee ? [depense(db, mois, tache, reglage, coutReel(reglage, erreur.usage, recherchesFaites, tache), erreur.usage)] : [];
    await noterEchec(db, tache, erreur, passager ? "en_tete" : erreur.suite, frais);
    return;
  }
  const cout = coutReel(reglage, lecture, recherchesFaites, tache);
  const frais = depense(db, mois, tache, reglage, cout, lecture);
  try {
    const analyse = analyser(lecture.texte, lecture.sources, {
      marques: (marques!.results as LigneMarque[]).map(versMarque), connus: (connus!.results as LigneGeo[]).map(versConnu), lieux: [contexte.ville, contexte.region],
    });
    const encore = "EXISTS (SELECT 1 FROM taches WHERE id = ?1 AND statut = 'encours')";
    await db.batch([
      // La réponse n'est écrite que si la question est encore réservée : jamais de doublon.
      db.prepare(
        `INSERT INTO reponses (id, client_id, question_id, releve_id, moteur, modele, texte, sources, requetes, geo, mentions,
           nomme, cite, rang, extrait, tronquee, version_marques, cout_micro, cree_le, recherche)
         SELECT ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21 WHERE ${encore}`,
      ).bind(
        tache.id, identifiant(), tache.client_id, tache.question_id, tache.releve_id, tache.moteur, lecture.modele.slice(0, 80),
        lecture.texte.slice(0, 40_000), analyse.sources, JSON.stringify(lecture.requetes), analyse.geo, analyse.mentions,
        analyse.nomme, reglage.rechercheWeb ? analyse.cite : 0, analyse.rang, analyse.extrait, lecture.tronquee ? 1 : 0, contexte.version_marques, cout, Date.now(),
        reglage.rechercheWeb ? 1 : 0,
      ),
      db.prepare(`UPDATE releves SET recues = recues + 1 WHERE id = ?2 AND ${encore}`).bind(tache.id, tache.releve_id),
      frais,
      db.prepare("DELETE FROM taches WHERE id = ?1").bind(tache.id),
      noterNouveaute(db, tache.client_id, contexte.version_marques),
    ]);
  } catch (erreur) {
    // La réponse est payée mais n'a pas pu être gardée. On compte la dépense et on ne la redemande pas.
    console.error(JSON.stringify({ evenement: "reponse_perdue", message: String(erreur).slice(0, 300) }));
    await noterEchec(db, tache, new ErreurMoteur("perdue"), "abandonner", [frais]);
    if (/maximum DB size|SQLITE_FULL|database or disk is full/i.test(String(erreur))) await interrompre(db, [tache.releve_id], "base_pleine", Date.now());
  }
}

/** Périme les vues du client. Si ses marques ont changé pendant l'analyse, demande aussi une relecture. */
export const noterNouveaute = (db: D1Database, clientId: string, versionLue: number): D1PreparedStatement =>
  db.prepare(
    `UPDATE clients SET version_donnees = version_donnees + 1, a_relire = CASE WHEN version_marques <> ?2 THEN 1 ELSE a_relire END WHERE id = ?1`,
  ).bind(clientId, versionLue);

async function noterEchec(db: D1Database, tache: Tache, erreur: ErreurMoteur, suite: ErreurMoteur["suite"] | "en_tete", frais: D1PreparedStatement[]): Promise<void> {
  const maintenant = Date.now();
  // Un refus lié au centre de données de passage se résout en réessayant depuis un autre.
  const permis = erreur.facturee ? ESSAIS_FACTURES : erreur.code === "region" ? ESSAIS_MAX * 4 : ESSAIS_MAX;
  const reessayer = suite === "en_tete" || (suite === "reessayer" && tache.essais < permis);
  const attente = Math.max(erreur.attendre * 1000, erreur.code === "region" ? MINUTE : MINUTE * 2 ** (tache.essais - 1));
  const suites: D1PreparedStatement[] = [
    ...frais,
    db.prepare(
      `UPDATE taches SET statut = ${reessayer ? SUITE_DANS_LA_FILE : "'echec'"}, pas_avant = ?2, bail_jusqua = NULL, reserve_micro = 0, erreur = ?3, detail = ?4 WHERE id = ?1`,
    // Aucune question en attente n'est plus ancienne que la durée de vie d'un relevé : celle-ci passera devant.
    ).bind(tache.id, suite === "en_tete" ? maintenant - AGE_MAX : maintenant + attente, erreur.code, erreur.detail),
  ];
  // Clé refusée ou crédit épuisé : les questions suivantes échoueraient de la même façon.
  if (suite === "arreter") {
    suites.push(db.prepare("UPDATE taches SET statut = 'echec', erreur = ?2, detail = ?3 WHERE moteur = ?1 AND statut = 'attente'")
      .bind(tache.moteur, erreur.code, erreur.detail));
  }
  await db.batch(suites);
  console.warn(JSON.stringify({ evenement: "moteur", moteur: tache.moteur, code: erreur.code, essai: tache.essais }));
}

/**
 * Rend à la file les questions abandonnées par un passage interrompu, puis clôt les relevés finis.
 * Renvoie la taille de la base, que Cloudflare joint à chaque réponse.
 */
export async function cloturer(db: D1Database, maintenant: number): Promise<number> {
  const lots = await db.batch([
    // Le moteur a pu répondre avant l'interruption, et donc facturer : le montant réservé compte dans la dépense.
    db.prepare(
      `INSERT INTO depenses (mois, client_id, moteur, profil, appels, cout_micro)
       SELECT ?2, client_id, moteur, 'interrompu', COUNT(*), SUM(reserve_micro) FROM taches WHERE statut = 'encours' AND bail_jusqua < ?1
       GROUP BY client_id, moteur
       ON CONFLICT (mois, client_id, moteur, profil) DO UPDATE SET appels = appels + excluded.appels, cout_micro = cout_micro + excluded.cout_micro`,
    ).bind(maintenant, moisDe(maintenant)),
    db.prepare(
      `UPDATE taches SET statut = CASE WHEN essais >= ?2 THEN 'echec' ELSE ${SUITE_DANS_LA_FILE} END, erreur = 'delai', detail = NULL,
         bail_jusqua = NULL, reserve_micro = 0
       WHERE statut = 'encours' AND bail_jusqua < ?1`,
    ).bind(maintenant, ESSAIS_FACTURES),
    db.prepare(
      `UPDATE clients SET version_donnees = version_donnees + 1, a_trier = 1, ${DEMANDER_ARBITRAGE} WHERE id IN (
         SELECT client_id FROM releves r WHERE r.statut = 'encours'
         AND NOT EXISTS (SELECT 1 FROM taches t WHERE t.releve_id = r.id AND t.statut IN ('attente', 'encours')))`,
    ),
    db.prepare(
      `UPDATE releves SET statut = 'termine', termine_le = ?1 WHERE statut = 'encours'
         AND NOT EXISTS (SELECT 1 FROM taches t WHERE t.releve_id = releves.id AND t.statut IN ('attente', 'encours'))`,
    ).bind(maintenant),
  ]);
  const { results } = await db.prepare("SELECT id FROM releves WHERE statut = 'encours' AND cree_le < ?1").bind(maintenant - AGE_MAX).all<{ id: string }>();
  await interrompre(db, results.map((r) => r.id), "expire", maintenant);
  return lots.at(-1)!.meta.size_after;
}

/** La base approche de sa limite : les relevés s'arrêtent avant de payer des réponses qu'elle ne pourrait pas garder. */
export async function arreterTout(db: D1Database, maintenant: number): Promise<void> {
  const { results } = await db.prepare("SELECT id FROM releves WHERE statut = 'encours'").all<{ id: string }>();
  await interrompre(db, results.map((r) => r.id), "base_pleine", maintenant);
}

// Relecture des réponses déjà en base quand une marque change

/** Chaque invocation dispose de 10 ms de calcul sur l'offre gratuite : un paquet se mesure en caractères. */
const PAQUET = { caracteres: 12_000, reponses: 6 };
const ECHECS_RELECTURE = 3;

export type Paquet = { clientId: string; ids: string[] };

export async function choisirRelectures(db: D1Database, lots: number): Promise<Paquet[]> {
  const client = await db.prepare("SELECT id, version_marques FROM clients WHERE a_relire = 1 ORDER BY random() LIMIT 1")
    .first<{ id: string; version_marques: number }>();
  if (!client) return [];
  // Les réponses récentes d'abord. Une réponse reste choisie tant que sa relecture n'a pas abouti, trois fois au plus.
  const { results } = await db.prepare(
    `SELECT id, length(texte) AS taille, echecs_relecture AS echecs FROM reponses WHERE client_id = ?1 AND version_marques < ?2 AND texte IS NOT NULL AND echecs_relecture < ?3
     ORDER BY version_marques DESC, rowid DESC LIMIT ?4`,
  ).bind(client.id, client.version_marques, ECHECS_RELECTURE, lots * PAQUET.reponses).all<{ id: string; taille: number; echecs: number }>();
  if (results.length === 0) {
    // Les noms de l'historique relu se trient ensuite.
    await db.prepare(`UPDATE clients SET a_relire = 0, a_trier = 1, ${DEMANDER_ARBITRAGE} WHERE id = ?1 AND version_marques = ?2`).bind(client.id, client.version_marques).run();
    return [];
  }
  const paquets: Paquet[] = [];
  let place = 0;
  for (const { id, taille, echecs } of results) {
    // Après un échec, chaque réponse repart seule : une seule fautive n'entraîne pas ses voisines.
    const poids = echecs > 0 ? PAQUET.caracteres : taille;
    const courant = paquets.at(-1);
    if (courant && courant.ids.length < PAQUET.reponses && poids <= place) courant.ids.push(id);
    else if (paquets.length === lots) break;
    else {
      paquets.push({ clientId: client.id, ids: [id] });
      place = PAQUET.caracteres;
    }
    place -= poids;
  }
  return paquets;
}

/** Note les paquets ratés. Une réponse qui échoue trois fois est laissée de côté, et les autres continuent. */
export async function noterRelecturesRatees(db: D1Database, paquets: Paquet[]): Promise<void> {
  if (paquets.length === 0) return;
  await db.prepare("UPDATE reponses SET echecs_relecture = echecs_relecture + 1 WHERE id IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(paquets.flatMap((p) => p.ids))).run();
}

/** Une marque corrigée peut changer les phrases qui parlent d'elle : le ton se relit alors, et seulement alors. */
const RELIRE_LE_TON = ["ton", "ton_motif", "ton_mots", "ton_phrase"].map((c) => `${c} = CASE WHEN extrait IS ?5 THEN ${c} END`).join(", ") + ", ton_essais = CASE WHEN extrait IS ?5 THEN ton_essais ELSE 0 END";

export async function relire(db: D1Database, { clientId, ids }: Paquet): Promise<void> {
  const [clients, marques, connus, reponses] = await db.batch([
    db.prepare("SELECT version_marques, ville, region FROM clients WHERE id = ?1").bind(clientId),
    db.prepare("SELECT * FROM marques WHERE client_id = ?1").bind(clientId),
    db.prepare(NOMS_CONNUS).bind(clientId),
    db.prepare("SELECT id, texte, sources FROM reponses WHERE client_id = ?1 AND id IN (SELECT value FROM json_each(?2)) AND texte IS NOT NULL").bind(clientId, JSON.stringify(ids)),
  ]);
  const client = clients!.results[0] as { version_marques: number; ville: string | null; region: string | null } | undefined;
  if (!client || reponses!.results.length === 0) return;
  const reperes = {
    marques: (marques!.results as LigneMarque[]).map(versMarque), connus: (connus!.results as LigneGeo[]).map(versConnu), lieux: [client.ville, client.region],
  };
  await db.batch([
    ...(reponses!.results as Array<{ id: string; texte: string; sources: string }>).map(({ id, texte, sources }) => {
      const a = analyser(texte, JSON.parse(sources) as SourceBrute[], reperes);
      return db.prepare(
        `UPDATE reponses SET nomme = ?2, cite = ?3 * recherche, rang = ?4, extrait = ?5, mentions = ?6, sources = ?7, geo = ?8, version_marques = ?9,
           ${RELIRE_LE_TON} WHERE id = ?1`,
      ).bind(id, a.nomme, a.cite, a.rang, a.extrait, a.mentions, a.sources, a.geo, client.version_marques);
    }),
    db.prepare("UPDATE clients SET version_donnees = version_donnees + 1 WHERE id = ?1").bind(clientId),
  ]);
}

// Ménage quotidien

const JOUR = 24 * 60 * MINUTE;

export async function menage(env: Env, maintenant: number): Promise<void> {
  const db = env.DB;
  const { retention } = await chargerReglages(db);
  // Par paquets, pour rester loin de la limite quotidienne d'écritures de l'offre gratuite.
  const effacer = (avant: number): D1PreparedStatement => db.prepare(
    `UPDATE reponses SET texte = NULL, extrait = NULL, ton_mots = NULL, ton_phrase = NULL, sources = '[]', requetes = '[]'
     WHERE id IN (SELECT id FROM reponses WHERE cree_le < ?1 AND texte IS NOT NULL ORDER BY cree_le LIMIT 3000)`,
  ).bind(avant);
  const lots = await db.batch([
    db.prepare("DELETE FROM sessions WHERE expire_le < ?1").bind(maintenant),
    db.prepare("DELETE FROM defis_utilises WHERE expire_le < ?1").bind(maintenant - JOUR),
    db.prepare("DELETE FROM essais WHERE fin < ?1").bind(maintenant - JOUR),
    db.prepare("DELETE FROM invitations WHERE expire_le < ?1").bind(maintenant - 30 * JOUR),
    db.prepare("DELETE FROM partages WHERE expire_le < ?1").bind(maintenant - 30 * JOUR),
    db.prepare("DELETE FROM vues WHERE cree_le < ?1").bind(maintenant - 2 * JOUR),
    db.prepare("DELETE FROM journal WHERE cree_le < ?1").bind(maintenant - 365 * JOUR),
    db.prepare("DELETE FROM google_vues WHERE lu_le < ?1").bind(maintenant - 30 * JOUR),
    db.prepare("DELETE FROM taches WHERE statut = 'echec' AND pas_avant < ?1").bind(maintenant - 30 * JOUR),
    // Un arbitrage abandonné après trois échecs a droit à une nouvelle chance chaque jour.
    db.prepare("UPDATE clients SET essais_arbitrage = 0 WHERE a_arbitrer = 1 AND essais_arbitrage > 0"),
    // Une phrase tirée d'une réponse ne survit pas à son texte.
    db.prepare("DELETE FROM affirmations WHERE NOT EXISTS (SELECT 1 FROM affirmations_reponses l JOIN reponses p ON p.id = l.reponse_id WHERE l.affirmation_id = affirmations.id AND p.texte IS NOT NULL)"),
    effacer(maintenant - retention * JOUR),
  ]);
  // À 80 % de la taille permise, les textes les plus anciens partent sans attendre leur terme. Le dernier mois reste.
  if (lots.at(-1)!.meta.size_after > 0.8 * tailleMax(env)) {
    const { meta } = await effacer(maintenant - 30 * JOUR).run();
    if (meta.changes > 0) {
      await db.prepare("INSERT INTO journal (cree_le, auteur, action, cible) VALUES (?1, 'L''application', 'textes_effaces', NULL)").bind(maintenant).run();
    }
  }
}
