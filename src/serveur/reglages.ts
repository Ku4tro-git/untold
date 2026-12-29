import { moisDe, moisPrecedent } from "../commun/calendrier.ts";
import { estimationParDefaut, MOTEURS, profilDe, reglageParDefaut, type MoteurId, type ReglageMoteur } from "../commun/moteurs.ts";

export type Reglages = {
  /** Nom de l'agence, affiché sur les rapports partagés. */
  agence: string;
  /** Dépense maximale par mois, en dollars, tous clients et moteurs confondus. */
  plafond: number;
  /** Au-delà de ce nombre de jours, le texte des réponses est effacé et les mesures restent. */
  retention: number;
  /** Faire lire à un modèle économique le ton des réponses qui nomment le client. */
  sentiment: boolean;
  moteurs: Record<MoteurId, ReglageMoteur>;
};

export function reglagesParDefaut(): Reglages {
  return {
    agence: "", plafond: 30, retention: 365, sentiment: true,
    moteurs: { chatgpt: reglageParDefaut("chatgpt"), gemini: reglageParDefaut("gemini"), claude: reglageParDefaut("claude") },
  };
}

export const requeteReglages = (db: D1Database): D1PreparedStatement =>
  db.prepare("SELECT valeur FROM reglages WHERE cle = 'general'");

export function lireReglages(valeur: string | null | undefined): Reglages {
  const defaut = reglagesParDefaut();
  if (!valeur) return defaut;
  const lu = JSON.parse(valeur) as Partial<Reglages>;
  const moteurs = { ...defaut.moteurs };
  for (const moteur of MOTEURS) moteurs[moteur] = { ...defaut.moteurs[moteur], ...lu.moteurs?.[moteur] };
  return { ...defaut, ...lu, moteurs };
}

export async function chargerReglages(db: D1Database): Promise<Reglages> {
  return lireReglages((await requeteReglages(db).first<{ valeur: string }>())?.valeur);
}

export const ecrireReglages = (db: D1Database, reglages: Reglages): D1PreparedStatement =>
  db.prepare("INSERT INTO reglages (cle, valeur) VALUES ('general', ?1) ON CONFLICT (cle) DO UPDATE SET valeur = ?1")
    .bind(JSON.stringify(reglages));

type Montants = Record<MoteurId, number>;

/**
 * Coût d'une réponse, en millionièmes de dollar.
 *   annonce  moyenne constatée dès cinq appels, sinon une estimation tirée des tarifs. Sert à l'affichage.
 *   reserve  montant bloqué avant l'appel. Il suit les réponses les plus chères et ne descend jamais
 *            sous l'estimation, sinon le plafond serait dépassé avant que la dépense réelle soit connue.
 */
export async function estimations(db: D1Database, reglages: Reglages, maintenant: number): Promise<{ annonce: Montants; reserve: Montants }> {
  const mois = moisDe(maintenant);
  const { results } = await db.prepare(
    `SELECT moteur, profil, SUM(cout_micro) AS cout, MAX(cout_max_micro) AS maximum, SUM(appels) AS appels,
       COALESCE(SUM(recherches) FILTER (WHERE mois = ?1), 0) AS recherches
     FROM depenses WHERE mois IN (?1, ?2) GROUP BY moteur, profil`,
  ).bind(mois, moisPrecedent(mois)).all<{ moteur: MoteurId; profil: string; cout: number; maximum: number; appels: number; recherches: number }>();
  const annonce = {} as Montants;
  const reserve = {} as Montants;
  for (const moteur of MOTEURS) {
    const reglage = reglages.moteurs[moteur];
    const lignes = results.filter((l) => l.moteur === moteur);
    const constat = lignes.find((l) => l.profil === profilDe(reglage) && l.appels >= 5);
    const moyenne = constat ? Math.ceil(constat.cout / constat.appels) : 0;
    annonce[moteur] = constat ? moyenne : estimationParDefaut(reglage, lignes.reduce((t, l) => t + l.recherches, 0));
    reserve[moteur] = Math.max(estimationParDefaut({ ...reglage, offertes: 0 }), moyenne, Math.min(constat?.maximum ?? 0, 3 * moyenne));
  }
  return { annonce, reserve };
}
