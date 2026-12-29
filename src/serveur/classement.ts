// Range les questions d'un site en grandes familles, sans que personne ait à le faire. Un seul appel sans recherche web
// pour toutes les questions d'un site, chez le modèle au tarif le plus bas dont la clé est posée. Quand aucun moteur
// ne répond, une règle sur les mots de la question prend le relais.

import { moisDe } from "../commun/calendrier.ts";
import { demander, familleDe, lireClassement } from "../commun/familles.ts";
import { coutDe, FICHES, MOTEURS, type MoteurId, type ReglageMoteur } from "../commun/moteurs.ts";
import type { Env } from "./env.ts";
import { DEMANDER_ARBITRAGE } from "./jeu.ts";
import { ErreurMoteur, type Usage } from "./moteurs/commun.ts";
import { cleDe, interroger } from "./moteurs/index.ts";
import { chargerReglages } from "./reglages.ts";

/** Après trois échecs, la règle de secours range ce qui reste. */
const ESSAIS_MAX = 3;
/** À joindre à toute écriture qui laisse une question sans catégorie. */
export const DEMANDER_CLASSEMENT = "a_classer = 1, essais_classement = 0";
/** Sépare ces appels de ceux des relevés : leur prix, cent fois plus bas, fausserait le coût moyen annoncé. */
const PROFIL = "classement";

/** Un site dont des questions attendent leur catégorie. L'essai se compte avant de commencer, comme pour l'arbitrage. */
export async function choisirClassement(db: D1Database): Promise<Array<{ id: string; essai: number }>> {
  const site = await db.prepare(
    `UPDATE clients SET essais_classement = essais_classement + 1
     WHERE id = (SELECT id FROM clients WHERE a_classer = 1 ORDER BY essais_classement, id LIMIT 1) RETURNING id, essais_classement AS essai`,
  ).first<{ id: string; essai: number }>();
  return site ? [site] : [];
}

type Offre = { moteur: MoteurId; reglage: ReglageMoteur; cle: string };

/** Les modèles utilisables, du moins cher au plus cher. Chaque nouvel essai passe au suivant. */
const offres = (env: Env): Offre[] => MOTEURS.flatMap((moteur): Offre[] => {
  const cle = cleDe(env, moteur);
  const [modele] = [...FICHES[moteur].modeles].sort((a, b) => a.entree + a.sortie - b.entree - b.sortie);
  return cle && modele ? [{ moteur, cle, reglage: { modele: modele.id, entree: modele.entree, sortie: modele.sortie, recherche: 0, offertes: 0, rechercheWeb: false, recherchesMax: 0 } }] : [];
}).sort((a, b) => a.reglage.entree + a.reglage.sortie - b.reglage.entree - b.reglage.sortie);

/** Coût prévu, en millionièmes de dollar : trois caractères par jeton en entrée, quarante jetons par question en sortie. */
const prevoir = (reglage: ReglageMoteur, message: string, questions: number): number =>
  coutDe(reglage, { entree: Math.ceil(message.length / 3), sortie: 400 + 40 * questions, recherches: 0 });

export async function classer(env: Env, { id, essai }: { id: string; essai: number }, maintenant: number): Promise<void> {
  const db = env.DB;
  const mois = moisDe(maintenant);
  const [sites, lues, depenses] = await db.batch([
    db.prepare("SELECT plafond_micro FROM clients WHERE id = ?1").bind(id),
    db.prepare("SELECT id, texte, theme FROM questions WHERE client_id = ?1 ORDER BY cree_le, id").bind(id),
    db.prepare("SELECT COALESCE(SUM(cout_micro), 0) AS total, COALESCE(SUM(cout_micro) FILTER (WHERE client_id = ?2), 0) AS site FROM depenses WHERE mois = ?1").bind(mois, id),
  ]);
  const site = sites!.results[0] as { plafond_micro: number | null } | undefined;
  if (!site) return;
  const questions = lues!.results as Array<{ id: string; texte: string; theme: string | null }>;
  const attendent = questions.filter((q) => q.theme === null);
  const existantes = [...new Set(questions.flatMap((q) => q.theme ?? []))];
  if (attendent.length === 0) {
    await db.prepare("UPDATE clients SET a_classer = 0, essais_classement = 0 WHERE id = ?1").bind(id).run();
    return;
  }

  const possibles = offres(env);
  const offre = essai <= ESSAIS_MAX ? possibles[(essai - 1) % Math.max(1, possibles.length)] : undefined;
  const message = demander(attendent.map((q) => q.texte), existantes);
  const { total, site: duSite } = depenses!.results[0] as { total: number; site: number };
  const prevu = offre ? prevoir(offre.reglage, message, attendent.length) : 0;
  const permis = total + prevu <= (await chargerReglages(db)).plafond * 1e6 && (site.plafond_micro === null || duSite + prevu <= site.plafond_micro);

  let familles: Array<string | null> | null = null;
  if (offre && permis) {
    const compter = (usage: Usage | null): D1PreparedStatement => {
      const cout = usage && usage.jetonsEntree + usage.jetonsSortie > 0 ? coutDe(offre.reglage, { entree: usage.jetonsEntree, sortie: usage.jetonsSortie, recherches: 0 }) : prevu;
      return db.prepare(
        `INSERT INTO depenses (mois, client_id, moteur, profil, appels, jetons_entree, jetons_sortie, cout_micro, cout_max_micro) VALUES (?1, ?2, ?3, '${PROFIL}', 1, ?4, ?5, ?6, ?6)
         ON CONFLICT (mois, client_id, moteur, profil) DO UPDATE SET appels = appels + 1, jetons_entree = jetons_entree + ?4, jetons_sortie = jetons_sortie + ?5,
           cout_micro = cout_micro + ?6, cout_max_micro = MAX(cout_max_micro, ?6)`,
      ).bind(mois, id, offre.moteur, usage?.jetonsEntree ?? 0, usage?.jetonsSortie ?? 0, cout);
    };
    try {
      const lecture = await interroger(offre.moteur, { question: message, lieu: { pays: "FR", ville: null, region: null, fuseau: "Europe/Paris" }, reglage: offre.reglage, cle: offre.cle });
      await compter(lecture).run();
      familles = lireClassement(lecture.texte, attendent.length, existantes);
    } catch (erreur) {
      if (!(erreur instanceof ErreurMoteur)) throw erreur;
      if (erreur.facturee) await compter(erreur.usage).run();
      console.warn(JSON.stringify({ evenement: "classement", moteur: offre.moteur, code: erreur.code, essai }));
    }
    // Le passage suivant réessaie, chez un autre moteur s'il y en a un.
    if (!familles && essai < ESSAIS_MAX) return;
  }

  // Une question que le moteur a sautée suit la règle de secours : aucune ne reste sans catégorie.
  const rangees = attendent.map((q, i) => ({ id: q.id, theme: familles?.[i] ?? familleDe(q.texte) }));
  await db.batch([
    // Une question rangée ou supprimée pendant l'appel garde son état.
    db.prepare(
      `UPDATE questions SET theme = json_extract(j.value, '$.theme') FROM json_each(?2) j
       WHERE questions.id = json_extract(j.value, '$.id') AND questions.client_id = ?1 AND questions.theme IS NULL`,
    ).bind(id, JSON.stringify(rangees)),
    db.prepare(
      `UPDATE clients SET a_classer = EXISTS (SELECT 1 FROM questions WHERE client_id = ?1 AND theme IS NULL), essais_classement = 0,
         version_donnees = version_donnees + 1, ${DEMANDER_ARBITRAGE} WHERE id = ?1`,
    ).bind(id),
  ]);
}
