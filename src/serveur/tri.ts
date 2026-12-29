// Trie les noms que les moteurs citent d'eux-mêmes et tient la liste des concurrents GEO d'un client.
// Tout se fait avec les réponses déjà en base : aucun appel payant.

import { trouver } from "../commun/detection.ts";
import { estService } from "../commun/reperage.ts";
import { versMarque, type LigneMarque } from "./analyse.ts";
import { identifiant } from "./securite/jetons.ts";

const JOUR = 86_400_000;
/** Un nom vu une seule fois en trois mois peut être une erreur du moteur ou de lecture : il attend une deuxième réponse. */
const FENETRE = 90 * JOUR;
const VUS_MIN = 2;
/** Noms triés à chaque passage, et noms retenus au total pour un client. */
const PAR_PASSAGE = 60;
const CONNUS_MAX = 300;

type Nom = { cle: string; nom: string };

/** Un client dont le relevé et la relecture sont finis, mais dont les noms attendent d'être triés. */
export async function choisirTri(db: D1Database): Promise<string[]> {
  const client = await db.prepare(
    `SELECT id FROM clients WHERE a_trier = 1 AND a_relire = 0
     AND NOT EXISTS (SELECT 1 FROM releves r WHERE r.client_id = clients.id AND r.statut = 'encours') ORDER BY random() LIMIT 1`,
  ).first<{ id: string }>();
  return client ? [client.id] : [];
}

/**
 * Fait relire les réponses qui contiennent un de ces noms sans l'avoir compté, par exemple parce qu'il n'y
 * est pas en gras. Les réponses plus anciennes que trois mois gardent leur lecture.
 */
export const relireAvec = (db: D1Database, clientId: string, noms: Nom[], maintenant: number): D1PreparedStatement[] => [
  db.prepare(
    `UPDATE reponses SET version_marques = 0, echecs_relecture = 0
     WHERE client_id = ?1 AND cree_le >= ?3 AND texte IS NOT NULL AND EXISTS (
       SELECT 1 FROM json_each(?2) n WHERE instr(reponses.texte, json_extract(n.value, '$.nom')) > 0
         AND NOT EXISTS (SELECT 1 FROM json_each(reponses.geo) v WHERE json_extract(v.value, '$.k') = json_extract(n.value, '$.cle')))`,
  ).bind(clientId, JSON.stringify(noms), maintenant - FENETRE),
  db.prepare("UPDATE clients SET a_relire = 1 WHERE id = ?1 AND EXISTS (SELECT 1 FROM reponses WHERE client_id = ?1 AND version_marques = 0 AND texte IS NOT NULL)").bind(clientId),
];

export async function trier(db: D1Database, clientId: string, maintenant: number): Promise<void> {
  const depuis = maintenant - FENETRE;
  const [clients, marques, connus, vus] = await db.batch([
    db.prepare("SELECT version_donnees AS version FROM clients WHERE id = ?1").bind(clientId),
    db.prepare("SELECT * FROM marques WHERE client_id = ?1").bind(clientId),
    db.prepare("SELECT cle, ecarte FROM concurrents_geo WHERE client_id = ?1").bind(clientId),
    // Le nom affiché est l'écriture la plus fréquente : MAX(n) désigne la ligne où SQLite prend les autres colonnes.
    db.prepare(
      `SELECT cle, nom, MAX(n) AS ecriture, SUM(n) AS total FROM (
         SELECT json_extract(v.value, '$.k') AS cle, json_extract(v.value, '$.n') AS nom, COUNT(*) AS n
         FROM reponses p, json_each(p.geo) v WHERE p.client_id = ?1 AND p.origine = 'api' AND p.cree_le >= ?2 GROUP BY 1, 2)
       WHERE cle NOT IN (SELECT cle FROM concurrents_geo WHERE client_id = ?1)
       GROUP BY cle HAVING total >= ?3 ORDER BY total DESC, cle LIMIT ?4`,
    ).bind(clientId, depuis, VUS_MIN, PAR_PASSAGE + 1),
  ]);
  const version = (clients!.results[0] as { version: number } | undefined)?.version;
  if (version === undefined) return;
  const suivies = (marques!.results as LigneMarque[]).map(versMarque);
  const deja = connus!.results as Array<{ cle: string; ecarte: number }>;
  const encore = vus!.results.length > PAR_PASSAGE;
  const place = Math.max(0, CONNUS_MAX - deja.length);
  const nouveaux = (vus!.results as Nom[]).slice(0, Math.min(PAR_PASSAGE, place))
    .filter(({ nom }) => trouver(nom, suivies).length === 0).map(({ cle, nom }) => ({ id: identifiant(), cle, nom, bas: nom.toLowerCase() }));

  // Un nom que les réponses écrivent aussi en minuscules est un mot courant : "Biporteurs", "Crédit d'impôt recherche".
  // La suite attendue écarte les adresses : "fidexio.fr" ne fait pas de Fidexio un mot courant.
  const { results: courants } = nouveaux.length === 0 ? { results: [] } : await db.prepare(
    `SELECT json_extract(n.value, '$.cle') AS cle FROM json_each(?2) n WHERE json_extract(n.value, '$.bas') <> json_extract(n.value, '$.nom') AND EXISTS (
       SELECT 1 FROM (SELECT texte FROM reponses WHERE client_id = ?1 AND texte IS NOT NULL ORDER BY cree_le DESC LIMIT 200)
       WHERE instr(texte, ' ' || json_extract(n.value, '$.bas') || ' ') > 0 OR instr(texte, ' ' || json_extract(n.value, '$.bas') || ',') > 0
         OR instr(texte, ' ' || json_extract(n.value, '$.bas') || 's ') > 0 OR instr(texte, '''' || json_extract(n.value, '$.bas') || ' ') > 0)`,
  ).bind(clientId, JSON.stringify(nouveaux)).all<{ cle: string }>();
  const mots = new Set(courants.map((l) => l.cle));
  const tries = nouveaux.map((n) => ({ ...n, ecarte: mots.has(n.cle) || estService(n.cle) ? 1 : 0 }));

  // "Cargolo" absorbe "Cargolo Family" : la relecture comptera l'un et l'autre sous le nom court.
  const courts = [...tries, ...deja].filter((n) => n.ecarte === 0).map((n) => n.cle);
  const retenus = tries.filter((n) => n.ecarte === 1 || !courts.some((court) => n.cle.startsWith(`${court} `)));
  const visibles = retenus.filter((n) => n.ecarte === 0);
  await db.batch([
    ...(retenus.length === 0 ? [] : [
      db.prepare(
        `INSERT OR IGNORE INTO concurrents_geo (id, client_id, cle, nom, ecarte, cree_le)
         SELECT json_extract(value, '$.id'), ?1, json_extract(value, '$.cle'), json_extract(value, '$.nom'), json_extract(value, '$.ecarte'), ?3 FROM json_each(?2)`,
      ).bind(clientId, JSON.stringify(retenus), maintenant),
    ]),
    ...(visibles.length === 0 ? [] : [
      db.prepare(
        `DELETE FROM concurrents_geo WHERE client_id = ?1 AND ecarte = 0 AND EXISTS (
           SELECT 1 FROM json_each(?2) n WHERE substr(concurrents_geo.cle, 1, length(json_extract(n.value, '$.cle')) + 1) = json_extract(n.value, '$.cle') || ' ')`,
      ).bind(clientId, JSON.stringify(visibles)),
      ...relireAvec(db, clientId, visibles, maintenant),
    ]),
    // Liste pleine : les noms que plus personne ne cite depuis trois mois laissent leur place aux suivants.
    ...(place > PAR_PASSAGE ? [] : [
      db.prepare(
        `DELETE FROM concurrents_geo WHERE client_id = ?1 AND ecarte = 0 AND cree_le < ?2 AND cle NOT IN (
           SELECT json_extract(v.value, '$.k') FROM reponses p, json_each(p.geo) v WHERE p.client_id = ?1 AND p.cree_le >= ?2)`,
      ).bind(clientId, depuis),
    ]),
    // Une réponse arrivée pendant le tri n'a pas été vue : le client reste alors dans la file.
    db.prepare("UPDATE clients SET a_trier = CASE WHEN version_donnees = ?2 AND ?3 = 0 THEN 0 ELSE 1 END, version_donnees = version_donnees + 1 WHERE id = ?1")
      .bind(clientId, version, encore && retenus.length > 0 ? 1 : 0),
  ]);
}
