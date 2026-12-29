// Vues calculées à partir des réponses. Le calcul se fait en SQL, et le résultat est gardé en base
// jusqu'à la prochaine donnée : une page consultée cent fois ne relit pas cent fois l'historique.

import { trouver, type Marque } from "../commun/detection.ts";
import { MOTEURS, type MoteurId } from "../commun/moteurs.ts";
import { motsPropres } from "../commun/reperage.ts";
import { comparer } from "../commun/statistiques.ts";
import { lirePlage, PERIODES, type Bilan, type Case, type Comparaison, type Compte, type Ecart, type Filtres, type LigneCategorie, type MarqueGeo, type MarqueSuivie, type Mesure, type Mouvement, type PeriodeToute, type Pointage, type Releve } from "../commun/types.ts";
import { versMarque, type LigneMarque } from "./analyse.ts";

const JOUR = 86_400_000;
/** Une donnée nouvelle périme la vue aussitôt. Sans elle, une période glissante se décale une fois par jour. */
const FRAICHEUR = JOUR;
/** À augmenter quand la forme d'une vue change : celles que la version précédente a gardées ne servent plus. */
const FORME = 6;

export async function vueGardee(
  db: D1Database, clientId: string, nom: string, maintenant: number, calculer: () => Promise<unknown>,
): Promise<string> {
  const cle = `${clientId}:${FORME}:${nom}`;
  const gardee = await db.prepare(
    "SELECT v.contenu FROM vues v JOIN clients c ON c.id = ?1 WHERE v.cle = ?2 AND v.version = c.version_donnees AND v.cree_le > ?3",
  ).bind(clientId, cle, maintenant - FRAICHEUR).first<{ contenu: string }>();
  if (gardee) return gardee.contenu;
  const version = (await db.prepare("SELECT version_donnees AS v FROM clients WHERE id = ?1").bind(clientId).first<{ v: number }>())?.v ?? 0;
  const contenu = JSON.stringify(await calculer());
  // Garder la vue n'est qu'une économie : quota d'écriture épuisé ou non, la page s'affiche.
  await db.prepare(
    `INSERT INTO vues (cle, version, contenu, cree_le) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT (cle) DO UPDATE SET version = ?2, contenu = ?3, cree_le = ?4`,
  ).bind(cle, version, contenu, maintenant).run().catch(() => undefined);
  return contenu;
}

type LigneReleve = { id: string; cree_le: number; termine_le: number | null; statut: Releve["statut"]; motif: string | null; origine: Releve["origine"]; prevues: number; recues: number };
export const COLONNES_RELEVE = "id, cree_le, termine_le, statut, motif, origine, prevues, recues";
export const versReleve = (l: LigneReleve): Releve => ({
  id: l.id, cree: l.cree_le, termine: l.termine_le, statut: l.statut, motif: l.motif, origine: l.origine, prevues: l.prevues, recues: l.recues,
});

export type Tranche = { debut: number; fin: number; releve: string | null };
/** Un relevé dure deux jours au plus : au-delà de trois, aucune de ses réponses ne peut plus arriver. */
export const PORTEE = 3 * JOUR;
const RIEN: Tranche = { debut: 0, fin: 0, releve: null };

/** Sous la moitié des réponses attendues, un relevé dit peu de chose : il ne remplace pas une vraie mesure. */
const plein = (r: Releve): boolean => r.recues >= 0.5 * r.prevues;

/**
 * "dernier" vise le dernier relevé fini qui a reçu au moins la moitié de ses réponses, et le compare au
 * précédent. Un nombre de jours compare à la période d'avant.
 */
function borner(periode: PeriodeToute, releves: Releve[], maintenant: number): { voulue: Tranche; avant: Tranche } {
  if (periode !== "dernier") {
    const duree = Number(periode) * JOUR;
    return {
      voulue: { debut: maintenant - duree, fin: maintenant + 1, releve: null },
      avant: { debut: maintenant - 2 * duree, fin: maintenant - duree, releve: null },
    };
  }
  const utiles = releves.filter((r) => r.recues > 0);
  const finis = utiles.filter((r) => r.statut !== "encours");
  const [dernier, avant] = [finis.filter(plein), finis, utiles].find((l) => l.length > 0) ?? [];
  const cadrer = (r: Releve | undefined): Tranche => (r ? { debut: r.cree, fin: r.cree + PORTEE, releve: r.id } : RIEN);
  return { voulue: cadrer(dernier), avant: cadrer(avant) };
}

/** Une plage de relevés choisie à la main. Elle s'arrête avant le relevé suivant, dont les réponses arrivent plus tard. */
async function bornerPlage(db: D1Database, clientId: string, plage: string): Promise<Tranche> {
  const [du, au] = lirePlage(plage) ?? ["", ""];
  const { results } = await db.prepare(
    `SELECT r.id, r.cree_le, (SELECT MIN(s.cree_le) FROM releves s WHERE s.client_id = ?1 AND s.recues > 0 AND s.cree_le > r.cree_le) AS suivant
     FROM releves r WHERE r.client_id = ?1 AND r.id IN (?2, ?3) ORDER BY r.cree_le`,
  ).bind(clientId, du, au).all<{ id: string; cree_le: number; suivant: number | null }>();
  const [premier, dernier] = [results[0], results.at(-1)];
  if (!premier || !dernier || (du !== au && results.length < 2)) return RIEN;
  if (premier.id === dernier.id) return { debut: premier.cree_le, fin: premier.cree_le + PORTEE, releve: premier.id };
  return { debut: premier.cree_le, fin: Math.min(dernier.cree_le + PORTEE, dernier.suivant ?? Infinity), releve: null };
}

/** Autant de relevés juste avant une plage qu'elle en contient, ou ceux qu'il y a. */
async function precederPlage(db: D1Database, clientId: string, voulue: Tranche): Promise<Tranche> {
  const { results } = await db.prepare(
    `SELECT id, cree_le FROM releves WHERE client_id = ?1 AND recues > 0 AND cree_le < ?2 ORDER BY cree_le DESC
     LIMIT (SELECT MAX(1, COUNT(*)) FROM releves WHERE client_id = ?1 AND recues > 0 AND cree_le >= ?2 AND cree_le < ?3 AND (?4 IS NULL OR id = ?4))`,
  ).bind(clientId, voulue.debut, voulue.fin, voulue.releve).all<{ id: string; cree_le: number }>();
  const premier = results.at(-1);
  if (!premier || voulue.fin === 0) return RIEN;
  return voulue.releve ? { debut: premier.cree_le, fin: premier.cree_le + PORTEE, releve: premier.id } : { debut: premier.cree_le, fin: voulue.debut, releve: null };
}

/**
 * La base gratuite admet cinq millions de lignes lues par jour, et chaque réponse en compte une par source et par nom.
 * Une longue période s'arrête donc aux relevés les plus récents, et l'écran le dit.
 */
export const REPONSES_LUES = 10_000;

/** Tranches à lire, coupées entre deux relevés si elles sont trop longues. `depuis` : date de cette coupure, ou nul. */
export async function cadrer(db: D1Database, client: Client, { periode, comparer }: Pick<Filtres, "periode" | "comparer">, releves: Releve[], maintenant: number, max = REPONSES_LUES): Promise<{ voulue: Tranche; avant: Tranche; depuis: number | null }> {
  const bornes = estToute(periode) ? borner(periode, releves, maintenant) : null;
  const voulue = bornes?.voulue ?? await bornerPlage(db, client.id, periode);
  const avant = comparer ? await bornerPlage(db, client.id, comparer) : bornes?.avant ?? await precederPlage(db, client.id, voulue);
  // Un seul relevé reste sous la limite : cent questions, dix fois, chez trois moteurs.
  if ((voulue.releve || voulue.fin === 0) && (avant.releve || avant.fin === 0)) return { voulue, avant, depuis: null };
  const { results } = await db.prepare("SELECT cree_le, recues FROM releves WHERE client_id = ?1 AND cree_le >= ?2 AND cree_le < ?3 AND recues > 0 ORDER BY cree_le DESC")
    .bind(client.id, Math.min(avant.debut, voulue.debut), Math.max(avant.fin, voulue.fin)).all<{ cree_le: number; recues: number }>();
  const couper = (t: Tranche): number | null => {
    if (t.releve) return null;
    let [lues, debut]: [number, number | null] = [0, null];
    for (const r of results) {
      if (r.cree_le < t.debut || r.cree_le >= t.fin) continue;
      lues += r.recues;
      if (lues > max && debut !== null) return debut;
      debut = r.cree_le;
    }
    return null;
  };
  const depuis = couper(voulue);
  return { voulue: { ...voulue, debut: depuis ?? voulue.debut }, avant: { ...avant, debut: couper(avant) ?? avant.debut }, depuis };
}

const TRAITS_MAX = 12;
export type LigneCase = Mesure & { question_id: string; moteur: MoteurId; rang: number | null; premier: number; traits: string };
export const versCase = (l: LigneCase): Case => ({
  n: l.n, nomme: l.nomme, cite: l.cite, citables: l.citables, rang: l.rang === null ? null : dixieme(l.rang), traits: l.traits.slice(-TRAITS_MAX),
});

/** Une durée ou le dernier relevé, par opposition à une plage choisie. */
export const estToute = (periode: string): periode is PeriodeToute => (PERIODES as readonly string[]).includes(periode);

const dixieme = (n: number): number => Math.round(n * 10) / 10;
const additionner = (lignes: Compte[]): Compte =>
  lignes.reduce((t, l) => ({ n: t.n + l.n, nomme: t.nomme + l.nomme, cite: t.cite + l.cite }), { n: 0, nomme: 0, cite: 0 });
const mesurer = (lignes: Mesure[]): Mesure => ({ ...additionner(lignes), citables: lignes.reduce((t, l) => t + l.citables, 0) });

/** Réponses visées par les filtres communs. Une catégorie vide désigne les questions pas encore classées. */
export const DANS_LA_TRANCHE = `p.client_id = ?1 AND p.cree_le >= ?2 AND p.cree_le < ?3 AND (?4 = 'tous' OR instr(?4, p.moteur) > 0) AND (?5 IS NULL OR p.releve_id = ?5)
  AND (?6 IS NULL OR p.question_id IN (SELECT id FROM questions WHERE client_id = ?1 AND COALESCE(theme, '') = ?6))`;
export const DANS_LA_PERIODE = `${DANS_LA_TRANCHE} AND p.origine = 'api'`;

export type Client = { id: string; nom: string };
/** Pose les six valeurs que DANS_LA_TRANCHE attend. */
export const lierA = (db: D1Database, client: Client, { moteur, theme }: Filtres) => (sql: string, t: Tranche, ...plus: unknown[]): D1PreparedStatement =>
  db.prepare(sql).bind(client.id, t.debut, t.fin, moteur, t.releve, theme, ...plus);

/** Une ligne par question et par moteur : la matière du pointage et de l'onglet des recherches. */
export const CASES = `SELECT p.question_id, p.moteur, COUNT(*) AS n, SUM(p.nomme) AS nomme, SUM(p.cite) AS cite, SUM(p.recherche) AS citables, AVG(p.rang) AS rang,
    COALESCE(SUM(p.rang = 1), 0) AS premier, group_concat(p.nomme + 2 * p.cite, '' ORDER BY p.cree_le, p.id) AS traits
  FROM reponses p WHERE ${DANS_LA_PERIODE} GROUP BY p.question_id, p.moteur`;

export type LigneQuestion = { id: string; texte: string; theme: string | null; active: number };
export const QUESTIONS = "SELECT id, texte, theme, active FROM questions WHERE client_id = ?1 AND (?2 IS NULL OR COALESCE(theme, '') = ?2) ORDER BY theme IS NULL, theme, cree_le, id";

/**
 * Compare deux périodes sur les seules cases (question et moteur) mesurées des deux côtés. Chaque case
 * pèse autant avant qu'après, le plus petit de ses deux effectifs : sinon, une question posée plus
 * souvent d'un côté ferait bouger le total sans qu'aucune réponse ait changé.
 */
function mettreEnRegard(lignes: LigneCase[], lignesAvant: LigneCase[]): Comparaison | null {
  const cle = (l: LigneCase): string => `${l.question_id} ${l.moteur}`;
  const anciennes = new Map(lignesAvant.map((l) => [cle(l), l]));
  const paires = lignes.flatMap((apres) => {
    const avant = anciennes.get(cle(apres));
    return avant ? [{ avant, apres }] : [];
  });
  if (paires.length === 0) return null;
  const ecart = (retenues: typeof paires, mesure: "nomme" | "cite", base: "n" | "citables"): Ecart => {
    const total = retenues.reduce((t, p) => t + Math.min(p.avant[base], p.apres[base]), 0);
    const cumuler = (cote: "avant" | "apres"): [number, number] => [
      retenues.reduce((t, p) => t + (p[cote][mesure] / p[cote][base]) * Math.min(p.avant[base], p.apres[base]), 0), total,
    ];
    return { avant: cumuler("avant"), apres: cumuler("apres") };
  };
  const sourcees = paires.filter(({ avant, apres }) => avant.citables > 0 && apres.citables > 0);
  return {
    nomme: ecart(paires, "nomme", "n"), cite: sourcees.length > 0 ? ecart(sourcees, "cite", "citables") : null,
    partielle: paires.length < lignes.length || paires.length < lignesAvant.length,
  };
}

/**
 * Le classement de toutes les marques est la lecture la plus longue de la base, qui en admet cinq millions
 * par jour sur l'offre gratuite. Une longue période s'arrête aux réponses les plus récentes, et l'écran le dit.
 */
export const REPONSES_CLASSEES = 7_500;

/**
 * Toutes les marques nommées, suivies ou non, avec leur place moyenne dans la réponse. Un nom écarté est compté
 * sans prendre de place. Une réponse dont le texte a été effacé avant la première lecture des noms n'a que le
 * rang de ses marques suivies. CROSS JOIN impose l'ordre de lecture : les noms d'une réponse, puis leur ligne
 * dans la liste du client. Sans lui, SQLite relit toute la liste pour chaque réponse.
 */
export const CLASSEMENT_GEO = `WITH choisies AS MATERIALIZED (
    SELECT p.id, p.moteur, p.mentions, p.geo FROM reponses p WHERE ${DANS_LA_PERIODE} ORDER BY p.cree_le DESC LIMIT ${REPONSES_CLASSEES}
  ), nommees AS (
    SELECT p.id AS reponse, p.moteur, json_extract(m.value, '$.m') AS marque, NULL AS nom, NULL AS cle, 0 AS ecarte,
      COALESCE(json_extract(m.value, '$.p'), json_extract(m.value, '$.r')) AS position FROM choisies p, json_each(p.mentions) m
    UNION ALL SELECT p.id, p.moteur, g.id, g.nom, g.cle, g.ecarte, json_extract(v.value, '$.p')
    FROM choisies p, json_each(p.geo) v CROSS JOIN concurrents_geo g ON g.client_id = ?1 AND g.cle = json_extract(v.value, '$.k')
  )
  SELECT marque AS id, MAX(nom) AS nom, MAX(cle) AS cle, MAX(ecarte) AS ecarte, COUNT(*) AS n, AVG(place) AS rang, SUM(place = 1) AS premier, ${MOTEURS.map((m) => `SUM(moteur = '${m}') AS ${m}`).join(", ")} FROM (
    SELECT moteur, marque, nom, cle, ecarte, SUM(1 - ecarte) OVER (PARTITION BY reponse ORDER BY position ROWS UNBOUNDED PRECEDING) AS place FROM nommees)
  GROUP BY marque`;

/** À égalité, l'ordre des lettres. La comparaison par langue coûte plusieurs millisecondes à son premier emploi, sur dix permises. */
const alphabetique = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

type LigneClassement = { id: string; nom: string | null; cle: string | null; ecarte: number; n: number; rang: number; premier: number } & Record<MoteurId, number>;

/** Marque suivie à laquelle chaque nom appartient déjà. Une seule lecture pour toute la liste : elle peut compter trois cents noms. */
function rattacher(noms: string[], suivies: Marque[]): Array<string | undefined> {
  const SEPARATEUR = "\n;\n";
  const occurrences = trouver(noms.join(SEPARATEUR), suivies);
  let [debut, i] = [0, 0];
  return noms.map((nom) => {
    const fin = debut + nom.length;
    while (i < occurrences.length && occurrences[i]!.debut < debut) i++;
    const premiere = occurrences[i];
    debut = fin + SEPARATEUR.length;
    return premiere && premiere.debut < fin ? premiere.marqueId : undefined;
  });
}

/** Au-delà de ce rang dans la liste, un nom ressemblant à une marque suivie n'est plus signalé. */
const SIGNALES = 60;

/** Réunit marques suivies et concurrents GEO. Un nom que l'on vient de suivre rejoint aussitôt sa marque, avant même la relecture. */
function classerGeo(lignes: LigneClassement[], suivies: MarqueSuivie[]): MarqueGeo[] {
  type Identite = Pick<MarqueGeo, "nom" | "estClient" | "suivie" | "couleur">;
  type Cumul = Omit<MarqueGeo, "rang" | "proche"> & { somme: number };
  const cumuls = new Map<string, Cumul>();
  const ajouter = (id: string, { nom, estClient, suivie, couleur }: Identite, l: Pick<LigneClassement, "n" | "rang" | "premier" | MoteurId>): void => {
    const cumul = cumuls.get(id) ?? { id, nom, estClient, suivie, couleur, n: 0, premier: 0, moteurs: { chatgpt: 0, gemini: 0, claude: 0 }, somme: 0 };
    cumul.n += l.n;
    cumul.premier += l.premier;
    cumul.somme += l.rang * l.n;
    for (const m of MOTEURS) cumul.moteurs[m] += l[m];
    cumuls.set(id, cumul);
  };
  const connue = new Map(suivies.map((marque) => [marque.id, { ...marque, suivie: true }]));
  for (const marque of connue.values()) if (marque.estClient) ajouter(marque.id, { ...marque, couleur: null }, { n: 0, rang: 0, premier: 0, chatgpt: 0, gemini: 0, claude: 0 });
  const releves = lignes.filter((ligne) => ligne.nom !== null);
  const rattaches = new Map(rattacher(releves.map((ligne) => ligne.nom!), suivies).map((marqueId, i) => [releves[i]!.id, marqueId]));
  for (const ligne of lignes) {
    const suivie = connue.get(ligne.nom === null ? ligne.id : (rattaches.get(ligne.id) ?? ""));
    if (suivie) ajouter(suivie.id, suivie, ligne);
    // Une marque retirée de la fiche garde ses mentions jusqu'à la fin de la relecture : elle n'a pas de nom ici.
    else if (ligne.nom !== null) ajouter(ligne.id, { nom: ligne.nom, estClient: false, suivie: false, couleur: null }, ligne);
  }
  const propres = suivies.map(({ id, nom }) => ({ id, nom, mots: motsPropres(nom) }));
  return [...cumuls.values()].sort((a, b) => b.n - a.n || alphabetique(a.nom, b.nom)).map(({ somme, ...marque }, i) => {
    const mots = marque.suivie || i >= SIGNALES ? [] : motsPropres(marque.nom);
    const proche = propres.find((suivie) => suivie.mots.some((mot) => mots.includes(mot)));
    return { ...marque, rang: marque.n > 0 ? dixieme(somme / marque.n) : null, proche: proche ? { id: proche.id, nom: proche.nom } : null };
  });
}

/** Relevés qui ont mesuré quelque chose, du plus récent au plus ancien. */
export async function listerReleves(db: D1Database, clientId: string, limite = 40): Promise<Releve[]> {
  const { results } = await db.prepare(`SELECT ${COLONNES_RELEVE} FROM releves WHERE client_id = ?1 AND recues > 0 ORDER BY cree_le DESC LIMIT ?2`)
    .bind(clientId, limite).all<LigneReleve>();
  return results.map(versReleve);
}

type LignePart = { id: string; moteur: MoteurId; theme: string; n: number; somme: number; premier: number };

export async function calculerPointage(db: D1Database, client: Client, filtres: Filtres, maintenant: number): Promise<Pointage> {
  const recents = await listerReleves(db, client.id);
  const { voulue, avant: precedente, depuis } = await cadrer(db, client, filtres, recents, maintenant);
  const lier = lierA(db, client, filtres);
  // Les courbes suivent les 26 derniers relevés, ou ceux de la plage choisie.
  const plage = !estToute(filtres.periode) && voulue.releve === null && voulue.fin > 0;
  const evolutive: Tranche = plage ? voulue : { debut: recents[25]?.cree ?? 0, fin: maintenant + 1, releve: null };
  const releves = estToute(filtres.periode) || recents.length < 40 ? recents
    : (await db.prepare(`SELECT ${COLONNES_RELEVE} FROM releves WHERE client_id = ?1 AND recues > 0 AND cree_le >= ?2 AND cree_le < ?3 ORDER BY cree_le DESC LIMIT 400`)
      .bind(client.id, Math.min(voulue.debut, evolutive.debut), evolutive.fin).all<LigneReleve>()).results.map(versReleve);

  const [questions, marques, actuelles, avant, parts, sources, classement, etat, application, categories, enFace, datesEnFace] = await db.batch([
    db.prepare(QUESTIONS).bind(client.id, filtres.theme),
    db.prepare("SELECT * FROM marques WHERE client_id = ?1 ORDER BY est_client DESC, cree_le").bind(client.id),
    lier(CASES, voulue),
    lier(CASES, precedente),
    // CROSS JOIN garde l'ordre de lecture : les réponses par leur index, puis la question de chacune.
    lier(
      `SELECT json_extract(m.value, '$.m') AS id, p.moteur, COALESCE(q.theme, '') AS theme, COUNT(*) AS n, SUM(json_extract(m.value, '$.r')) AS somme, SUM(json_extract(m.value, '$.r') = 1) AS premier
       FROM reponses p CROSS JOIN questions q ON q.id = p.question_id CROSS JOIN json_each(p.mentions) m WHERE ${DANS_LA_PERIODE} GROUP BY 1, 2, 3`, voulue),
    lier(
      `SELECT json_extract(s.value, '$.d') AS domaine, COUNT(DISTINCT p.id) AS citee, MAX(json_extract(s.value, '$.m')) AS marque
       FROM reponses p, json_each(p.sources) s
       WHERE ${DANS_LA_PERIODE} AND p.recherche = 1 AND json_extract(s.value, '$.c') = 1 AND json_extract(s.value, '$.d') <> ''
       GROUP BY 1 ORDER BY citee DESC, domaine LIMIT 8`, voulue),
    lier(CLASSEMENT_GEO, voulue),
    db.prepare("SELECT MAX(a_relire, a_trier) AS attente FROM clients WHERE id = ?1").bind(client.id),
    // Compare, sur les mêmes questions, l'API et ce qui a été recopié depuis l'application.
    db.prepare(
      `SELECT p.moteur, p.origine, COUNT(*) AS n, SUM(p.nomme) AS nomme, SUM(p.cite) AS cite
       FROM (SELECT DISTINCT question_id, moteur FROM reponses WHERE client_id = ?1 AND origine = 'application' AND cree_le >= ?2 AND (?3 = 'tous' OR instr(?3, moteur) > 0)
         AND (?4 IS NULL OR question_id IN (SELECT id FROM questions WHERE client_id = ?1 AND COALESCE(theme, '') = ?4))) o
       CROSS JOIN reponses p ON p.question_id = o.question_id AND p.moteur = o.moteur AND p.cree_le >= ?2
       GROUP BY p.moteur, p.origine`,
    ).bind(client.id, maintenant - 90 * JOUR, filtres.moteur, filtres.theme),
    // Sans recherche web, un moteur ne peut citer aucun site. Un texte effacé a perdu ses sources. Ni l'un ni l'autre ne se comptent.
    lier(
      `SELECT COALESCE(q.theme, '') AS theme, COUNT(*) AS n, SUM(p.nomme) AS client, SUM(json_array_length(p.mentions) > p.nomme) AS concurrents,
         SUM(p.recherche = 1 AND p.texte IS NOT NULL) AS citables,
         SUM(p.recherche = 1 AND p.texte IS NOT NULL AND NOT EXISTS (SELECT 1 FROM json_each(p.sources) s WHERE json_extract(s.value, '$.c') = 1 AND json_extract(s.value, '$.d') <> '')) AS sansSource
       FROM reponses p CROSS JOIN questions q ON q.id = p.question_id WHERE ${DANS_LA_PERIODE} GROUP BY 1 ORDER BY q.theme IS NULL, 1`, voulue),
    ...(filtres.comparer ? [lier(`SELECT json_extract(m.value, '$.m') AS id, COUNT(*) AS n FROM reponses p, json_each(p.mentions) m WHERE ${DANS_LA_PERIODE} GROUP BY 1`, precedente),
      db.prepare("SELECT MIN(cree_le) AS du, MAX(cree_le) AS au FROM releves WHERE client_id = ?1 AND recues > 0 AND cree_le >= ?2 AND cree_le < ?3 AND (?4 IS NULL OR id = ?4)")
        .bind(client.id, precedente.debut, precedente.fin, precedente.releve)] : []),
  ]);

  const lignes = actuelles!.results as LigneCase[];
  const lignesAvant = avant!.results as LigneCase[];
  const suivies = (marques!.results as LigneMarque[]).map(versMarque);
  const cliente = suivies.find((m) => m.estClient)?.id;
  // Une marque retirée de la fiche garde ses mentions jusqu'à la fin de la relecture : elle ne compte plus ici.
  const partsLues = (parts!.results as LignePart[]).filter((l) => suivies.some((m) => m.id === l.id));
  const total = (retenues: LignePart[]): number => retenues.reduce((t, l) => t + l.n, 0);
  const dresser = (cases: LigneCase[], mentions: LignePart[]): Bilan => {
    const nommees = cases.filter((l) => l.rang !== null);
    const poids = nommees.reduce((t, l) => t + l.nomme, 0);
    return {
      ...mesurer(cases), premier: cases.reduce((t, l) => t + l.premier, 0),
      rang: poids > 0 ? dixieme(nommees.reduce((t, l) => t + l.rang! * l.nomme, 0) / poids) : null,
      voix: [total(mentions.filter((l) => l.id === cliente)), total(mentions)],
    };
  };

  // Une case compte peu de réponses : seul un écart qui dépasse le hasard est signalé, et sous trois réponses aucun ne le peut.
  const mouvements: Mouvement[] = [];
  for (const apres of lignes) {
    const ancienne = lignesAvant.find((l) => l.question_id === apres.question_id && l.moteur === apres.moteur);
    if (!ancienne || Math.min(ancienne.n, apres.n) < 3 || !comparer(apres.nomme, apres.n, ancienne.nomme, ancienne.n)?.net) continue;
    const reduire = ({ n, nomme, cite }: Compte): Compte => ({ n, nomme, cite });
    mouvements.push({ questionId: apres.question_id, moteur: apres.moteur, avant: reduire(ancienne), apres: reduire(apres) });
  }

  // La courbe suit la même règle que le tableau : elle saute les relevés presque vides, sauf s'il n'y en a pas d'autres.
  const traces = new Set((releves.some(plein) ? releves.filter(plein) : releves).map((r) => r.id));
  const bilans = application!.results as Array<Compte & { moteur: MoteurId; origine: "api" | "application" }>;

  const noms = classement!.results as LigneClassement[];
  const geo = classerGeo(noms.filter((l) => l.ecarte === 0), suivies);

  // Relevé par relevé, en une seule lecture : la marque est cherchée telle quelle dans le texte enregistré, sans
  // déplier la liste des noms de chaque réponse. La courbe GEO ne montre que cinq marques à côté du client.
  const comptees = [
    ...suivies.map(({ id }) => ({ id, geo: false, motif: `"m":${JSON.stringify(id)}` })),
    ...geo.filter((marque) => !marque.suivie).slice(0, 5).map(({ id }) => ({ id, geo: true, motif: `"k":${JSON.stringify(noms.find((l) => l.id === id)!.cle)}` })),
  ];
  const { results: evolution } = await lier(
    `SELECT p.releve_id AS id, MIN(p.cree_le) AS date, COUNT(*) AS n${comptees.map((c, i) => `, SUM(instr(p.${c.geo ? "geo" : "mentions"}, ?${i + 7}) > 0) AS c${i}`).join("")}
     FROM reponses p WHERE ${DANS_LA_PERIODE} GROUP BY p.releve_id ORDER BY date`, evolutive, ...comptees.map((c) => c.motif),
  ).all<{ id: string; date: number; n: number } & Record<string, number>>();
  const presences = (ligne: Record<string, unknown>, enGeo: boolean): Record<string, number> =>
    Object.fromEntries(comptees.flatMap((c, i) => (c.geo === enGeo && ligne[`c${i}`] ? [[c.id, ligne[`c${i}`] as number]] : [])));

  const bilan = dresser(lignes, partsLues);
  return {
    client, depuis,
    releve: releves.find((l) => l.id === voulue.releve) ?? null,
    releves: releves.slice(0, 12),
    total: bilan,
    comparaison: mettreEnRegard(lignes, lignesAvant),
    enFace: enFace ? {
      ...(datesEnFace!.results[0] as { du: number; au: number }),
      n: lignesAvant.reduce((t, l) => t + l.n, 0),
      marques: Object.fromEntries((enFace.results as Array<{ id: string; n: number }>).filter((l) => suivies.some((m) => m.id === l.id)).map((l) => [l.id, l.n])),
    } : null,
    categories: categories!.results as LigneCategorie[],
    parMoteur: Object.fromEntries(MOTEURS.filter((m) => lignes.some((l) => l.moteur === m)).map((m) => [m, dresser(lignes.filter((l) => l.moteur === m), partsLues.filter((l) => l.moteur === m))])),
    questions: rangerCases(questions!.results as LigneQuestion[], lignes),
    mouvements: mouvements.sort((x, y) => (y.apres.nomme / y.apres.n - y.avant.nomme / y.avant.n) - (x.apres.nomme / x.apres.n - x.avant.nomme / x.avant.n)),
    marques: suivies
      .map(({ id, nom, estClient, couleur }) => {
        const siennes = partsLues.filter((l) => l.id === id);
        const n = total(siennes);
        const themes: Record<string, number> = {};
        for (const l of siennes) themes[l.theme] = (themes[l.theme] ?? 0) + l.n;
        return {
          id, nom, estClient, couleur, n, rang: n > 0 ? dixieme(siennes.reduce((t, l) => t + l.somme, 0) / n) : null, premier: siennes.reduce((t, l) => t + l.premier, 0),
          moteurs: Object.fromEntries(MOTEURS.map((m) => [m, total(siennes.filter((l) => l.moteur === m))])) as Record<MoteurId, number>, themes,
        };
      })
      .sort((x, y) => y.n - x.n),
    evolution: evolution.filter(({ id }) => traces.has(id)).map((l) => ({ releveId: l.id, date: l.date, n: l.n, marques: presences(l, false) })),
    sources: (sources!.results as Array<{ domaine: string; citee: number; marque: string | null }>)
      .map(({ domaine, citee, marque }) => ({ domaine, citee, marqueId: marque })),
    geo: {
      n: Math.min(bilan.n, REPONSES_CLASSEES), marques: geo,
      parReleve: Object.fromEntries(evolution.map((l) => [l.id, presences(l, true)])),
      ecartes: noms.filter((l) => l.ecarte === 1).sort((x, y) => y.n - x.n || alphabetique(x.nom!, y.nom!)).slice(0, 40).map(({ id, nom, n }) => ({ id, nom: nom!, n })),
      enCours: (etat!.results[0] as { attente: number } | undefined)?.attente === 1,
    },
    application: MOTEURS.flatMap((m) => {
      const lu = (origine: string): Compte => additionner(bilans.filter((l) => l.moteur === m && l.origine === origine));
      return lu("application").n > 0 ? [{ moteur: m, api: lu("api"), application: lu("application") }] : [];
    }),
  };
}

/** Une question retirée du suivi reste dans le tableau tant qu'elle a des réponses sur la période. */
export const rangerCases = (questions: LigneQuestion[], lignes: LigneCase[]): Pointage["questions"] =>
  questions.map(({ id, texte, theme, active }) => ({
    id, texte, theme, active: active === 1,
    cases: Object.fromEntries(lignes.filter((l) => l.question_id === id).map((l) => [l.moteur, versCase(l)])),
  })).filter((question) => question.active || Object.keys(question.cases).length > 0);

/** Ce qu'un client peut lire : ni les concurrents que son agence n'a pas déclarés, ni la raison d'un relevé coupé. */
export const pourLecteur = (p: Pointage): Pointage => {
  const taire = (r: Releve): Releve => ({ ...r, motif: null });
  return { ...p, geo: null, releve: p.releve && taire(p.releve), releves: p.releves.map(taire) };
};
