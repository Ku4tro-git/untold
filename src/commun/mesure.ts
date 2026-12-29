// Comparer un travail à son départ. Un moteur muet d'un côté fausserait l'autre : seuls comptent ceux qui ont répondu aux deux.

import { MISSION, type StatutMission } from "./jeu.ts";
import { MOTEURS, type MoteurId } from "./moteurs.ts";
import { comparer } from "./statistiques.ts";
import type { MesureMission } from "./types.ts";

type Compte = [favorables: number, total: number];
const entendu = (m: MesureMission, moteur: MoteurId): boolean => (m.moteurs[moteur]?.[1] ?? 0) > 0;
const communs = (mesures: MesureMission[]): MoteurId[] => MOTEURS.filter((moteur) => mesures.every((m) => entendu(m, moteur)));
const reunir = (mesures: MesureMission[], moteurs: MoteurId[]): Compte =>
  mesures.flatMap((m) => moteurs.map((x) => m.moteurs[x]!)).reduce<Compte>(([k, n], c) => [k + c[0], n + c[1]], [0, 0]);

/** Une mesure compte quand elle a des réponses à opposer au départ. Une source absente au départ n'a rien à quoi se comparer : la voir revenir suffit. */
export const compte = (depart: MesureMission, m: MesureMission): boolean => m.n > 0 && (depart.n === 0 || communs([depart, m]).length > 0);

/** Une part plus haute qu'au départ, chez les moteurs entendus des deux côtés. */
export function auDessus(depart: MesureMission, m: MesureMission): boolean {
  if (depart.n === 0) return m.k > 0;
  const moteurs = communs([depart, m]);
  const [[k0, n0], [k, n]] = [reunir([depart], moteurs), reunir([m], moteurs)];
  return k * n0 > k0 * n;
}

/**
 * Une suite de mesures au-dessus du départ, assez haute pour ne pas tenir au hasard. Sans cette
 * condition, une mission sur deux serait gagnée sans que rien n'ait changé : le départ n'est qu'un tirage parmi d'autres.
 */
function confirme(depart: MesureMission, suite: MesureMission[]): boolean {
  if (depart.n === 0) return true;
  const moteurs = communs([depart, ...suite]);
  const [[k0, n0], [k, n]] = [reunir([depart], moteurs), reunir(suite, moteurs)];
  return comparer(k, n, k0, n0)?.net === true && k * n0 > k0 * n;
}

/**
 * Rejoue les mesures dans l'ordre et s'arrête à celle qui décide. Une mesure que rien ne relie au départ ne compte ni pour ni
 * contre. Un progrès lent se juge sur toute la suite, un progrès tardif sur ses deux derniers relevés : l'un des deux suffit.
 */
export function juger(depart: MesureMission, mesures: MesureMission[]): { statut: StatutMission; clos: number | null; mesures: MesureMission[] } {
  let comptees = 0;
  let suite: MesureMission[] = [];
  for (const [i, m] of mesures.entries()) {
    if (!compte(depart, m)) continue;
    comptees++;
    suite = auDessus(depart, m) ? [...suite, m] : [];
    const gagnee = suite.length >= MISSION.confirmation && (confirme(depart, suite) || confirme(depart, suite.slice(-MISSION.confirmation)));
    const statut = gagnee ? "gagnee" : comptees >= MISSION.essais ? "sans_effet" : null;
    if (statut) return { statut, clos: m.date, mesures: mesures.slice(0, i + 1) };
  }
  return { statut: "a_verifier", clos: null, mesures };
}
