// La règle du jeu, commune au serveur et à l'interface. Une case est une question chez un moteur. Rien ne s'y gagne
// par un clic : tout vient des réponses reçues. Trois réponses par case bougent beaucoup d'elles-mêmes, donc une case
// ne se prend et ne se perd qu'après deux manches d'accord.

import type { MoteurId } from "./moteurs.ts";
import { ROBOTS } from "./robots.ts";

/**
 * Ce qu'un relevé dit d'une case, une lettre par état.
 * t : le client est nommé dans plus de la moitié des réponses, et aucun concurrent suivi ne l'est davantage.
 * d : un concurrent suivi passe la moitié et devance le client, qui est nommé quand même.
 * a : un concurrent suivi passe la moitié, et le client n'est jamais nommé.
 * l : personne ne passe la moitié.
 */
export type Lettre = "t" | "d" | "a" | "l";
/** Question pas encore posée à ce relevé, ou moteur qui n'y a pas répondu. */
export const ABSENTE = ".";

/** `rival` : réponses qui nomment le concurrent suivi le plus présent dans la case. L'ordre des noms ne compte pas : il change d'une réponse à l'autre. */
export function lireCase({ n, nomme, rival }: { n: number; nomme: number; rival: number }): Lettre {
  if (nomme * 2 > n && nomme >= rival) return "t";
  if (rival * 2 > n) return nomme > 0 ? "d" : "a";
  return "l";
}

/**
 * Case acquise ou non après chaque manche. Elle change de main quand deux manches de suite disent la même chose. Un moteur
 * en panne ne dit rien. Une majuscule ouvre l'histoire d'une case déjà acquise avant la première manche gardée.
 */
export function rejouer(passe: string): boolean[] {
  let [acquise, avant] = [false, ""];
  return [...passe].map((signe) => {
    const lettre = signe.toLowerCase();
    if (lettre !== signe) acquise = true;
    if (lettre === ABSENTE) return acquise;
    if (avant && (lettre === "t") === (avant === "t")) acquise = lettre === "t";
    avant = lettre;
    return acquise;
  });
}

/**
 * Où en est une case. "tenue" : acquise, et la dernière manche le confirme. "a_defendre" : acquise, mais la dernière manche
 * dit le contraire. "a_confirmer" : gagnée à la dernière manche seulement. Les trois autres sont celles de `Lettre`.
 */
export type Position = "tenue" | "a_defendre" | "a_confirmer" | "disputee" | "adverse" | "libre";
export function positionDe(passe: string): Position {
  // Un moteur muet à la dernière manche laisse la case où elle était.
  const lettre = passe.replaceAll(ABSENTE, "").at(-1)?.toLowerCase();
  const acquise = rejouer(passe).at(-1) === true;
  if (lettre === "t") return acquise ? "tenue" : "a_confirmer";
  if (acquise) return "a_defendre";
  return lettre === "d" ? "disputee" : lettre === "a" ? "adverse" : "libre";
}

/** Manches de suite, en partant de la plus récente, où la case est restée dans la même main. Celle qui l'a prise compte avec celle qui l'a confirmée. */
export function anciennete(passe: string): number {
  const mains = rejouer(passe);
  let n = 0;
  for (let i = mains.length - 1; i >= 0 && mains[i] === mains.at(-1); i--) if (passe[i] !== ABSENTE) n++;
  // Tenue depuis plus longtemps que ce qui est gardé : la manche qui l'a prise n'est plus là pour être comptée.
  return mains.at(-1) && !mains[0] ? n + 1 : n;
}

/**
 * Deux relevés rapprochés ne font qu'une manche, celle du premier : payer un relevé de plus ne confirme rien et ne rejoue
 * rien. Le second ne remplace le premier que s'il est nettement plus complet, comme après un essai sur trois questions.
 */
export const ECART_ENTRE_MANCHES = 20 * 3_600_000;
export const MANCHES_GARDEES = 12;

/** Paliers, du silence à l'évidence. `des` : part des cases acquises à partir de laquelle on y entre. Un palier peut se perdre. */
export const PALIERS = [
  { nom: "Non-dit", des: 0 }, { nom: "Murmure", des: 0.1 }, { nom: "Écho", des: 0.25 },
  { nom: "Bouche-à-oreille", des: 0.45 }, { nom: "Référence", des: 0.65 }, { nom: "Évidence", des: 0.85 },
] as const;

/** Palier atteint, et nombre de cases qui manquent pour le suivant. */
export function palierDe(tenues: number, cases: number): { rang: number; nom: string; suivant: { nom: string; manque: number } | null } {
  const part = cases > 0 ? tenues / cases : 0;
  const rang = PALIERS.findLastIndex((p) => part >= p.des);
  const suivant = PALIERS[rang + 1];
  return { rang, nom: PALIERS[rang]!.nom, suivant: suivant && cases > 0 ? { nom: suivant.nom, manque: Math.ceil(suivant.des * cases - 1e-9) - tenues } : null };
}

/**
 * Trophées. Les quatre premiers constatent un fait : une phrase suffit à les prouver. Les autres jugent un niveau, et
 * demandent la même chose à deux manches de suite.
 */
export const GENRES_TROPHEE = [
  "premier_mot", "premiere_source", "trois_voix", "seul_en_scene",
  "carton_plein", "renversement", "cinq_de_suite", "devant", "theme", "moitie", "portes_ouvertes", "mission",
] as const;
export type GenreTrophee = (typeof GENRES_TROPHEE)[number];

export const GENRES_MISSION = ["question", "site", "page", "acces"] as const;
export type GenreMission = (typeof GENRES_MISSION)[number];
export type StatutMission = "en_cours" | "a_verifier" | "gagnee" | "sans_effet" | "abandonnee";
/** Une mission est gagnée après deux manches de suite nettement au-dessus de son départ (voir mesure.ts), et close sans effet au bout de quatre. */
export const MISSION = { confirmation: 2, essais: 4, ouvertes: 30 } as const;

/** Robots qui lisent un site au moment de répondre : eux seuls décident si une page peut être citée. */
export const robotsDeReponse = (moteur?: MoteurId): string[] => ROBOTS.filter((r) => r.usage === "reponse" && (!moteur || r.moteur === moteur)).map((r) => r.nom);
