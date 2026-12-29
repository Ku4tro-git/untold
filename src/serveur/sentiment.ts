// Lit le ton des réponses qui nomment un client, et compare leurs affirmations à ce qu'écrit son site. Plusieurs réponses
// par appel, réduites aux phrases qui parlent de lui, sans recherche web, chez le modèle au tarif le plus bas. Le montant
// est retenu sous le plafond avant chaque appel.

import { cleAffirmation, demanderVerification, estVerifiable, lireVerification, SCHEMA_AFFIRMATIONS, type PageLue } from "../commun/affirmations.ts";
import { moisDe } from "../commun/calendrier.ts";
import { coutDe, FICHES, MOTEURS, type MoteurId, type ReglageMoteur } from "../commun/moteurs.ts";
import { demanderTon, lireTon, phrasesSur, REPONSES_PAR_APPEL, SCHEMA_TON, type Motif, type Ton } from "../commun/sentiment.ts";
import type { ComptesTon, Filtres, VueAffirmations, VueSentiment } from "../commun/types.ts";
import { lirePagesDuSite } from "./acces.ts";
import { versMarque, type LigneMarque } from "./analyse.ts";
import type { Env } from "./env.ts";
import { ErreurMoteur, type Forme, type Usage } from "./moteurs/commun.ts";
import { cleDe, interroger } from "./moteurs/index.ts";
import { chargerReglages, type Reglages } from "./reglages.ts";
import { identifiant } from "./securite/jetons.ts";
import { cadrer, DANS_LA_PERIODE, lierA, listerReleves, type Client } from "./vues.ts";

const JOUR = 86_400_000;
const HEURE = 3_600_000;
/** Les réponses plus anciennes ne sont pas lues : une première mise en route ne repasse pas toute l'histoire. */
const RECUL = 90 * JOUR;
const SORTIE_MAX = 2048;
const CARACTERES_MAX = 20_000;
/** Sépare ces appels de ceux des relevés, dont ils fausseraient le coût moyen annoncé. */
const PROFIL = "sentiment";

/** Les mêmes conditions que l'index reponses_sans_ton, mot pour mot : sans elles, SQLite ne s'en sert pas. */
const A_LIRE = "nomme = 1 AND ton IS NULL AND ton_essais < 2 AND texte IS NOT NULL AND origine = 'api' AND NOT (moteur = 'gemini' AND recherche = 1)";

type Offre = { moteur: MoteurId; reglage: ReglageMoteur; cle: string };
/** Un modèle par fournisseur dont la clé est posée, du moins cher au plus cher. À prix égal, Claude Haiku passe devant. */
const offres = (env: Env): Offre[] => [...MOTEURS].reverse().flatMap((moteur): Offre[] => {
  const cle = cleDe(env, moteur);
  const [modele] = [...FICHES[moteur].modeles].sort((a, b) => a.entree + a.sortie - b.entree - b.sortie);
  return cle && modele ? [{ moteur, cle, reglage: { modele: modele.id, entree: modele.entree, sortie: modele.sortie, recherche: 0, offertes: 0, rechercheWeb: false, recherchesMax: 0 } }] : [];
}).sort((a, b) => a.reglage.entree + a.reglage.sortie - b.reglage.entree - b.reglage.sortie);

/** Montant retenu avant l'appel : trois caractères par jeton en entrée, et toute la longueur permise en sortie. */
const prevoir = (reglage: ReglageMoteur, message: string): number => coutDe(reglage, { entree: Math.ceil(message.length / 3) + 400, sortie: SORTIE_MAX, recherches: 0 });

const PAUSE = "sentiment_pause";
const ENGAGE = "(SELECT COALESCE(SUM(cout_micro), 0) FROM depenses WHERE mois = ?1) + (SELECT COALESCE(SUM(reserve_micro), 0) FROM taches WHERE statut = 'encours')";
const ENGAGE_SITE = "(SELECT COALESCE(SUM(cout_micro), 0) FROM depenses WHERE mois = ?1 AND client_id = c.id) + (SELECT COALESCE(SUM(reserve_micro), 0) FROM taches WHERE statut = 'encours' AND client_id = c.id)";

/** Un site dont des réponses attendent, s'il lui reste du budget. Un site au plafond ne bloque pas les autres. */
export async function choisirSentiment(env: Env, reglages: Reglages, maintenant: number): Promise<string[]> {
  if (!reglages.sentiment || offres(env).length === 0) return [];
  const site = await env.DB.prepare(
    `SELECT c.id FROM clients c WHERE c.a_relire = 0
       AND EXISTS (SELECT 1 FROM reponses WHERE client_id = c.id AND cree_le > ?2 AND ${A_LIRE})
       AND ${ENGAGE} < ?3 AND (c.plafond_micro IS NULL OR ${ENGAGE_SITE} < c.plafond_micro)
       AND NOT EXISTS (SELECT 1 FROM reglages WHERE cle = '${PAUSE}' AND CAST(valeur AS INTEGER) > ?4)
     ORDER BY random() LIMIT 1`,
  ).bind(moisDe(maintenant), maintenant - RECUL, Math.round(reglages.plafond * 1e6), maintenant).first<{ id: string }>();
  return site ? [site.id] : [];
}

/**
 * Retient le montant dans la dépense du mois, en une seule instruction qui vérifie les deux plafonds. Un appel interrompu
 * laisse ce montant compté : mieux vaut trop que pas assez.
 */
async function retenir(db: D1Database, mois: string, clientId: string, moteur: MoteurId, reserve: number, plafond: number): Promise<boolean> {
  const { meta } = await db.prepare(
    `INSERT INTO depenses (mois, client_id, moteur, profil, appels, cout_micro, cout_max_micro)
     SELECT ?1, c.id, ?3, '${PROFIL}', 1, ?4, 0 FROM clients c
     WHERE c.id = ?2 AND ${ENGAGE} + ?4 <= ?5 AND (c.plafond_micro IS NULL OR ${ENGAGE_SITE} + ?4 <= c.plafond_micro)
     ON CONFLICT (mois, client_id, moteur, profil) DO UPDATE SET appels = appels + 1, cout_micro = cout_micro + ?4`,
  ).bind(mois, clientId, moteur, reserve, Math.round(plafond * 1e6)).run();
  return meta.changes > 0;
}

/** Remplace le montant retenu par le vrai. `usage` nul : le fournisseur n'a rien déclaré, le montant retenu fait foi. */
function solder(db: D1Database, mois: string, clientId: string, { moteur, reglage }: Offre, reserve: number, usage: Usage | null, facture: boolean): D1PreparedStatement {
  const declare = usage !== null && usage.jetonsEntree + usage.jetonsSortie > 0;
  const cout = !facture ? 0 : declare ? coutDe(reglage, { entree: usage.jetonsEntree, sortie: usage.jetonsSortie, recherches: 0 }) : reserve;
  return db.prepare(
    `UPDATE depenses SET appels = appels - ?5, jetons_entree = jetons_entree + ?6, jetons_sortie = jetons_sortie + ?7,
       cout_micro = cout_micro + ?8, cout_max_micro = MAX(cout_max_micro, ?9) WHERE mois = ?1 AND client_id = ?2 AND moteur = ?3 AND profil = ?4`,
  ).bind(mois, clientId, moteur, PROFIL, facture ? 0 : 1, facture ? usage?.jetonsEntree ?? 0 : 0, facture ? usage?.jetonsSortie ?? 0 : 0, cout - reserve, cout);
}

type Issue = { texte: string } | "facture" | "rien";

/**
 * Pose une question fermée au premier modèle qui répond. "facture" : l'appel a coûté sans servir, il ne se refait pas
 * ailleurs dans la foulée. "rien" : aucun appel facturé. Une clé refusée ou un plafond atteint mettent alors en pause.
 */
async function consulter(env: Env, clientId: string, message: string, forme: Omit<Forme, "sortieMax">, maintenant: number): Promise<Issue> {
  const db = env.DB;
  const mois = moisDe(maintenant);
  const { plafond } = await chargerReglages(db);
  let sansBudget = false;
  for (const offre of offres(env)) {
    const reserve = prevoir(offre.reglage, message);
    if (!(await retenir(db, mois, clientId, offre.moteur, reserve, plafond))) { sansBudget = true; continue; }
    try {
      const lecture = await interroger(offre.moteur, {
        question: message, lieu: { pays: "FR", ville: null, region: null, fuseau: "Europe/Paris" }, reglage: offre.reglage, cle: offre.cle, forme: { ...forme, sortieMax: SORTIE_MAX },
      });
      await solder(db, mois, clientId, offre, reserve, lecture, true).run();
      return { texte: lecture.texte };
    } catch (erreur) {
      if (!(erreur instanceof ErreurMoteur)) throw erreur;
      await solder(db, mois, clientId, offre, reserve, erreur.usage, erreur.facturee).run();
      console.warn(JSON.stringify({ evenement: forme.nom, moteur: offre.moteur, code: erreur.code }));
      if (erreur.facturee) return "facture";
    }
  }
  await db.prepare("INSERT INTO reglages (cle, valeur) VALUES (?1, ?2) ON CONFLICT (cle) DO UPDATE SET valeur = ?2").bind(PAUSE, String(maintenant + (sansBudget ? HEURE / 4 : HEURE))).run();
  return "rien";
}

const DANS = "id IN (SELECT value FROM json_each(?1))";

export async function lireSentiment(env: Env, clientId: string, maintenant: number): Promise<void> {
  const db = env.DB;
  const [marques, attendues] = await db.batch([
    db.prepare("SELECT * FROM marques WHERE client_id = ?1").bind(clientId),
    // L'essai se compte avant de commencer : une réponse qui ferait échouer l'appel n'y revient que deux fois.
    db.prepare(
      `UPDATE reponses SET ton_essais = ton_essais + 1 WHERE id IN (
         SELECT id FROM (SELECT id, SUM(length(texte)) OVER (ORDER BY cree_le DESC, id) AS cumul, ROW_NUMBER() OVER (ORDER BY cree_le DESC, id) AS rang
           FROM (SELECT id, cree_le, texte FROM reponses WHERE client_id = ?1 AND cree_le > ?2 AND ${A_LIRE} ORDER BY cree_le DESC, id LIMIT ${REPONSES_PAR_APPEL}))
         WHERE rang = 1 OR cumul <= ${CARACTERES_MAX}) RETURNING id, texte`,
    ).bind(clientId, maintenant - RECUL),
  ]);
  const suivies = (marques!.results as LigneMarque[]).map(versMarque);
  const cliente = suivies.find((m) => m.estClient);
  const lues = (attendues!.results as Array<{ id: string; texte: string }>).map(({ id, texte }) => ({ id, phrases: phrasesSur(texte, suivies) }));
  if (lues.length === 0 || !cliente) return;
  const utiles = lues.filter((l) => l.phrases.length > 0);
  // Rien à lire dans ces réponses : elles ne reviennent pas, et les autres ne les attendent pas.
  const vides = lues.filter((l) => l.phrases.length === 0).map((l) => l.id);
  if (vides.length > 0) await db.prepare(`UPDATE reponses SET ton_essais = 2 WHERE ${DANS}`).bind(JSON.stringify(vides)).run();
  if (utiles.length === 0) return;

  const textes = utiles.map((l) => l.phrases);
  const issue = await consulter(env, clientId, demanderTon(cliente.nom, textes), { nom: "tons", schema: SCHEMA_TON }, maintenant);
  if (issue === "facture") return;
  if (issue === "rien") {
    await db.prepare(`UPDATE reponses SET ton_essais = MAX(0, ton_essais - 1) WHERE ${DANS}`).bind(JSON.stringify(utiles.map((l) => l.id))).run();
    return;
  }
  const tons = lireTon(issue.texte, textes);
  const rangees = utiles.flatMap(({ id }, i) => (tons[i] ? [{ id, ...tons[i] }] : []));
  if (rangees.length === 0) return;
  // Les phrases vérifiables sont mises de côté. Déjà connues, elles ne font qu'ajouter une réponse à leur compte.
  const faits = utiles.flatMap(({ id, phrases }, i) => (tons[i] ? phrases.filter(estVerifiable).map((phrase) => ({ reponse: id, id: identifiant(), phrase, cle: cleAffirmation(phrase) })) : []));
  await db.batch([
    db.prepare(
      `UPDATE reponses SET ton = json_extract(j.value, '$.ton'), ton_motif = json_extract(j.value, '$.motif'), ton_mots = json_extract(j.value, '$.mots'), ton_phrase = json_extract(j.value, '$.phrase')
       FROM json_each(?2) j WHERE reponses.id = json_extract(j.value, '$.id') AND reponses.client_id = ?1 AND reponses.nomme = 1`,
    ).bind(clientId, JSON.stringify(rangees)),
    db.prepare("DELETE FROM affirmations_reponses WHERE reponse_id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(rangees.map((r) => r.id))),
    db.prepare(
      `INSERT INTO affirmations (id, client_id, cle, phrase) SELECT json_extract(value, '$.id'), ?1, json_extract(value, '$.cle'), json_extract(value, '$.phrase') FROM json_each(?2) WHERE true
       ON CONFLICT (client_id, cle) DO NOTHING`,
    ).bind(clientId, JSON.stringify(faits)),
    db.prepare(
      `INSERT INTO affirmations_reponses (affirmation_id, reponse_id) SELECT DISTINCT a.id, json_extract(j.value, '$.reponse') FROM json_each(?2) j CROSS JOIN affirmations a ON a.client_id = ?1 AND a.cle = json_extract(j.value, '$.cle')
       WHERE true ON CONFLICT DO NOTHING`,
    ).bind(clientId, JSON.stringify(faits)),
    db.prepare("UPDATE clients SET version_donnees = version_donnees + 1 WHERE id = ?1").bind(clientId),
  ]);
}

// Affirmations

/** Phrases vérifiées par appel. */
const PHRASES_PAR_APPEL = 30;
/** Un site change peu : au-delà, il est relu avant de juger une nouvelle phrase. */
const SITE_VALABLE = 30 * JOUR;

/** Un site dont des phrases attendent d'être comparées. Il attend que tous ses tons soient lus : un seul appel suffit alors. */
export async function choisirVerification(env: Env, reglages: Reglages, maintenant: number): Promise<string[]> {
  if (!reglages.sentiment || offres(env).length === 0) return [];
  const site = await env.DB.prepare(
    `SELECT c.id FROM clients c WHERE EXISTS (SELECT 1 FROM affirmations WHERE client_id = c.id AND verdict IS NULL AND essais < 2)
       AND NOT EXISTS (SELECT 1 FROM reponses WHERE client_id = c.id AND cree_le > ?2 AND ${A_LIRE})
       AND ${ENGAGE} < ?3 AND (c.plafond_micro IS NULL OR ${ENGAGE_SITE} < c.plafond_micro)
       AND NOT EXISTS (SELECT 1 FROM reglages WHERE cle = '${PAUSE}' AND CAST(valeur AS INTEGER) > ?4)
     ORDER BY random() LIMIT 1`,
  ).bind(moisDe(maintenant), maintenant - RECUL, Math.round(reglages.plafond * 1e6), maintenant).first<{ id: string }>();
  return site ? [site.id] : [];
}

type LignePages = { domaine: string; contenu: string; lu_le: number };

export async function verifierAffirmations(env: Env, clientId: string, maintenant: number): Promise<void> {
  const db = env.DB;
  const [marques, gardees] = await db.batch([
    db.prepare("SELECT nom, domaines FROM marques WHERE client_id = ?1 AND est_client = 1").bind(clientId),
    db.prepare("SELECT domaine, contenu, lu_le FROM pages_site WHERE client_id = ?1").bind(clientId),
  ]);
  const cliente = marques!.results[0] as { nom: string; domaines: string } | undefined;
  if (!cliente) return;
  const domaine = (JSON.parse(cliente.domaines) as string[])[0] ?? "";
  const gardee = gardees!.results[0] as LignePages | undefined;
  if (!gardee || gardee.domaine !== domaine || gardee.lu_le < maintenant - SITE_VALABLE) {
    // Lire le site ne coûte rien. La comparaison attend la minute suivante, dans sa propre invocation.
    const contenu = JSON.stringify(domaine ? await lirePagesDuSite(domaine) : []);
    await db.batch([
      db.prepare("INSERT INTO pages_site (client_id, domaine, contenu, lu_le) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (client_id) DO UPDATE SET domaine = ?2, contenu = ?3, lu_le = ?4").bind(clientId, domaine, contenu, maintenant),
      ...(gardee && gardee.contenu !== contenu ? [db.prepare("UPDATE affirmations SET verdict = NULL, preuve = NULL, url = NULL, essais = 0 WHERE client_id = ?1").bind(clientId)] : []),
      db.prepare("UPDATE clients SET version_donnees = version_donnees + 1 WHERE id = ?1").bind(clientId),
    ]);
    return;
  }
  const passages = (JSON.parse(gardee.contenu) as PageLue[]).flatMap((p) => p.passages.map((texte) => ({ url: p.url, texte }))).slice(0, 90);
  if (passages.length === 0) {
    // Sans référence, rien ne se juge. Une nouvelle lecture du site remettra ces phrases en attente.
    await db.prepare("UPDATE affirmations SET essais = 2 WHERE client_id = ?1 AND verdict IS NULL").bind(clientId).run();
    return;
  }
  const { results: phrases } = await db.prepare(
    `UPDATE affirmations SET essais = essais + 1 WHERE id IN (SELECT id FROM affirmations WHERE client_id = ?1 AND verdict IS NULL AND essais < 2 LIMIT ${PHRASES_PAR_APPEL}) RETURNING id, phrase`,
  ).bind(clientId).all<{ id: string; phrase: string }>();
  if (phrases.length === 0) return;
  const [dites, ecrites] = [phrases.map((p) => p.phrase), passages.map((p) => p.texte)];
  const issue = await consulter(env, clientId, demanderVerification(cliente.nom, dites, ecrites), { nom: "affirmations", schema: SCHEMA_AFFIRMATIONS }, maintenant);
  if (issue === "facture") return;
  if (issue === "rien") {
    await db.prepare(`UPDATE affirmations SET essais = MAX(0, essais - 1) WHERE ${DANS}`).bind(JSON.stringify(phrases.map((p) => p.id))).run();
    return;
  }
  const paires = lireVerification(issue.texte, dites, ecrites);
  if (!paires) return;
  const verdicts = phrases.map(({ id }, i) => {
    const preuve = paires.has(i) ? passages[paires.get(i)!]! : null;
    return { id, verdict: preuve ? "contredite" : "ras", preuve: preuve?.texte ?? null, url: preuve?.url ?? null };
  });
  await db.batch([
    db.prepare(
      `UPDATE affirmations SET verdict = json_extract(j.value, '$.verdict'), preuve = json_extract(j.value, '$.preuve'), url = json_extract(j.value, '$.url'),
         -- Un passage déjà écarté par l'agence le reste pour les phrases suivantes.
         ecartee_le = (SELECT MAX(e.ecartee_le) FROM affirmations e WHERE e.client_id = ?1 AND e.url = json_extract(j.value, '$.url') AND e.preuve = json_extract(j.value, '$.preuve'))
       FROM json_each(?2) j WHERE affirmations.id = json_extract(j.value, '$.id') AND affirmations.client_id = ?1`,
    ).bind(clientId, JSON.stringify(verdicts)),
    db.prepare("UPDATE clients SET version_donnees = version_donnees + 1 WHERE id = ?1").bind(clientId),
  ]);
}

/** Les affirmations que le site contredit, réunies par passage : dix façons de se tromper sur un prix font une seule erreur. */
export async function calculerAffirmations(db: D1Database, client: Client, maintenant: number): Promise<VueAffirmations> {
  const depuis = maintenant - RECUL;
  const [comptes, pages, lignes] = await db.batch([
    db.prepare(
      `SELECT (SELECT COUNT(*) FROM reponses WHERE client_id = ?1 AND cree_le > ?2 AND origine = 'api' AND nomme = 1 AND ton IS NOT NULL) AS n,
         (SELECT COUNT(*) FROM affirmations WHERE client_id = ?1 AND verdict IS NOT NULL) AS verifiees, (SELECT COUNT(*) FROM affirmations WHERE client_id = ?1 AND verdict IS NULL AND essais < 2) AS attente`).bind(client.id, depuis),
    db.prepare("SELECT domaine, contenu, lu_le FROM pages_site WHERE client_id = ?1").bind(client.id),
    db.prepare(
      `SELECT a.id, a.phrase, a.preuve, a.url, a.ecartee_le AS ecartee, p.id AS reponse, p.moteur, p.cree_le AS cree, p.question_id AS question, q.texte, p.releve_id AS releve
       FROM affirmations a CROSS JOIN affirmations_reponses l ON l.affirmation_id = a.id CROSS JOIN reponses p ON p.id = l.reponse_id AND p.nomme = 1 AND p.cree_le > ?2 CROSS JOIN questions q ON q.id = p.question_id
       WHERE a.client_id = ?1 AND a.verdict = 'contredite' ORDER BY p.cree_le DESC, p.id LIMIT 500`).bind(client.id, depuis),
  ]);
  type Ligne = { id: string; phrase: string; preuve: string; url: string; ecartee: number | null; reponse: string; moteur: MoteurId; cree: number; question: string; texte: string; releve: string | null };
  const lues = pages!.results[0] as LignePages | undefined;
  const contenu = lues ? (JSON.parse(lues.contenu) as PageLue[]) : [];
  return {
    client, ...(comptes!.results[0] as { n: number; verifiees: number; attente: number }),
    site: lues ? { domaine: lues.domaine, lu: lues.lu_le, pages: contenu.map((p) => p.url), passages: contenu.reduce((t, p) => t + p.passages.length, 0) } : null,
    lignes: [...Map.groupBy(lignes!.results as Ligne[], (l) => `${l.url} ${l.preuve}`).values()].map((groupe) => {
      const [derniere] = groupe as [Ligne, ...Ligne[]];
      const { id, phrase, preuve, url, ecartee, cree, question, texte, releve } = derniere;
      return {
        id, phrase, preuve, url, ecartee: ecartee !== null, vu: cree, question: { id: question, texte }, releve, k: new Set(groupe.map((l) => l.reponse)).size,
        moteurs: MOTEURS.filter((m) => groupe.some((l) => l.moteur === m)), autres: new Set(groupe.map((l) => l.id)).size - 1,
      };
    }).sort((a, b) => b.k - a.k || b.vu - a.vu),
  };
}

// Vue

const PHRASES_MONTREES = 200;
const RIEN: ComptesTon = { positif: 0, neutre: 0, reserve: 0, negatif: 0 };

export async function calculerSentiment(db: D1Database, client: Client, filtres: Filtres, maintenant: number): Promise<Omit<VueSentiment, "arret">> {
  const { voulue, avant, depuis } = await cadrer(db, client, filtres, await listerReleves(db, client.id), maintenant);
  const lier = lierA(db, client, filtres);
  const COMPTES = `SELECT p.moteur, p.ton, COUNT(*) AS n FROM reponses p WHERE ${DANS_LA_PERIODE} AND p.nomme = 1 AND p.ton IS NOT NULL GROUP BY 1, 2`;
  const [comptes, anciens, restes, themes, phrases] = await db.batch([
    lier(COMPTES, voulue), lier(COMPTES, avant),
    lier(
      `SELECT COUNT(*) AS n, COALESCE(SUM(p.moteur = 'gemini' AND p.recherche = 1), 0) AS exclues,
         COALESCE(SUM(p.ton IS NULL AND p.ton_essais < 2 AND p.texte IS NOT NULL AND p.cree_le > ?7 AND NOT (p.moteur = 'gemini' AND p.recherche = 1)), 0) AS attente
       FROM reponses p WHERE ${DANS_LA_PERIODE} AND p.nomme = 1`, voulue, maintenant - RECUL),
    lier(
      `SELECT p.ton = 'positif' AS bon, COALESCE(p.ton_motif, 'autre') AS motif, lower(p.ton_mots) AS mots, COUNT(*) AS n FROM reponses p
       WHERE ${DANS_LA_PERIODE} AND p.nomme = 1 AND p.ton IN ('positif', 'negatif', 'reserve') GROUP BY 1, 2, 3 ORDER BY n DESC, mots`, voulue),
    lier(
      `SELECT p.id, p.question_id AS question, q.texte, p.moteur, p.ton, p.ton_motif AS motif, p.ton_phrase AS phrase, p.cree_le AS cree, p.releve_id AS releve
       FROM reponses p CROSS JOIN questions q ON q.id = p.question_id
       WHERE ${DANS_LA_PERIODE} AND p.nomme = 1 AND p.ton IN ('negatif', 'reserve') AND p.ton_phrase IS NOT NULL
       ORDER BY p.ton = 'reserve', p.cree_le DESC, p.id LIMIT ${PHRASES_MONTREES}`, voulue),
  ]);
  type Compte = { moteur: MoteurId; ton: Ton; n: number };
  const moteurs: VueSentiment["moteurs"] = {};
  for (const l of comptes!.results as Compte[]) (moteurs[l.moteur] ??= { ...RIEN })[l.ton] = l.n;
  const passe = { ...RIEN };
  for (const l of anciens!.results as Compte[]) passe[l.ton] += l.n;
  type LigneTheme = { bon: number; motif: Motif; mots: string | null; n: number };
  /** Les thèmes du plus fréquent au moins fréquent, avec les mots des réponses qui reviennent dans chacun. */
  const reunir = (bon: number): VueSentiment["eloges"] => [...Map.groupBy((themes!.results as LigneTheme[]).filter((l) => l.bon === bon), (l) => l.motif)]
    .map(([motif, lignes]) => ({ motif, n: lignes.reduce((t, l) => t + l.n, 0), mots: lignes.flatMap((l) => l.mots ?? []).slice(0, 3) })).sort((a, b) => b.n - a.n);
  return {
    client, depuis, ...(restes!.results[0] as { n: number; attente: number; exclues: number }), moteurs, avant: passe,
    eloges: reunir(1), reproches: reunir(0), phrases: phrases!.results as VueSentiment["phrases"],
  };
}

/** Ce qui empêche la lecture d'avancer, dit à l'écran quand des réponses attendent. */
export async function direArret(env: Env, clientId: string, maintenant: number): Promise<VueSentiment["arret"]> {
  const reglages = await chargerReglages(env.DB);
  if (!reglages.sentiment) return "coupee";
  if (offres(env).length === 0) return "sans_cle";
  const plein = await env.DB.prepare(`SELECT ${ENGAGE} >= ?3 OR (c.plafond_micro IS NOT NULL AND ${ENGAGE_SITE} >= c.plafond_micro) AS plein FROM clients c WHERE c.id = ?2`)
    .bind(moisDe(maintenant), clientId, Math.round(reglages.plafond * 1e6)).first<{ plein: number }>();
  return plein?.plein ? "plafond" : null;
}
