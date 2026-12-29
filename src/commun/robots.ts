// Lit un fichier robots.txt comme le font les robots des trois moteurs (RFC 9309) : le groupe qui nomme le
// robot l'emporte sur le groupe général, et parmi ses règles, la plus longue l'emporte.

import type { MoteurId } from "./moteurs.ts";

/** Ce que fait le robot. Sans `reponse` ni `reglage`, le site ne peut pas servir de source. */
export type UsageRobot = "reponse" | "reglage" | "visite" | "entrainement";
export type Robot = { nom: string; moteur: MoteurId; usage: UsageRobot };

/** D'après la documentation d'OpenAI, de Google et d'Anthropic, relue en décembre 2026. */
export const ROBOTS: readonly Robot[] = [
  { nom: "OAI-SearchBot", moteur: "chatgpt", usage: "reponse" },
  { nom: "ChatGPT-User", moteur: "chatgpt", usage: "visite" },
  { nom: "GPTBot", moteur: "chatgpt", usage: "entrainement" },
  { nom: "Googlebot", moteur: "gemini", usage: "reponse" },
  { nom: "Google-Extended", moteur: "gemini", usage: "reglage" },
  { nom: "Claude-SearchBot", moteur: "claude", usage: "reponse" },
  { nom: "Claude-User", moteur: "claude", usage: "visite" },
  { nom: "ClaudeBot", moteur: "claude", usage: "entrainement" },
];

type Regle = { permet: boolean; chemin: string };
type Groupe = { agents: string[]; regles: Regle[] };
export type Robots = { groupes: Groupe[]; plans: string[] };

/** Nom d'un robot sans sa version : "GPTBot/1.1" vaut "gptbot". L'étoile vaut pour tous. */
const nomDeRobot = (valeur: string): string => (/^\*(?:\s|$)/.test(valeur) ? "*" : (/^[a-z_-]+/i.exec(valeur)?.[0] ?? "").toLowerCase());

/** Coupe chaque ligne à la main : une expression régulière sur une ligne sans fin prendrait plusieurs secondes. */
export function lireRobots(texte: string): Robots {
  const groupes: Groupe[] = [];
  const plans: string[] = [];
  let courant: Groupe | null = null;
  let enTete = false;
  for (const brute of texte.replace(/^\uFEFF/, "").split(/[\r\n]+/)) {
    const diese = brute.indexOf("#");
    const ligne = diese < 0 ? brute : brute.slice(0, diese);
    const deux = ligne.indexOf(":");
    if (deux < 0) continue;
    const cle = ligne.slice(0, deux).trim().toLowerCase();
    const valeur = ligne.slice(deux + 1).trim();
    if (cle === "sitemap") {
      if (plans.length < 20 && valeur) plans.push(valeur.slice(0, 500));
    } else if (cle === "user-agent") {
      // Plusieurs lignes User-agent partagent les mêmes règles, jusqu'à la première qui autorise ou interdit.
      if (!enTete || !courant) groupes.push((courant = { agents: [], regles: [] }));
      courant.agents.push(nomDeRobot(valeur));
      enTete = true;
    } else if (cle === "allow" || cle === "disallow") {
      enTete = false;
      if (courant && valeur) courant.regles.push({ permet: cle === "allow", chemin: valeur });
    }
  }
  return { groupes, plans };
}

/** "/prive*" et "/fin$" : l'étoile vaut n'importe quelle suite, le dollar la fin de l'adresse. */
function correspond(chemin: string, motif: string): boolean {
  const ancre = motif.endsWith("$");
  const morceaux = (ancre ? motif.slice(0, -1) : motif).split("*");
  if (!chemin.startsWith(morceaux[0]!)) return false;
  let position = morceaux[0]!.length;
  for (const [i, morceau] of morceaux.entries()) {
    if (i === 0) continue;
    if (ancre && i === morceaux.length - 1) return chemin.length - morceau.length >= position && chemin.endsWith(morceau);
    const trouve = chemin.indexOf(morceau, position);
    if (trouve < 0) return false;
    position = trouve + morceau.length;
  }
  return !ancre || position === chemin.length;
}

/** Règles qui s'adressent à ce robot, et si elles le nomment. */
export function reglesDe({ groupes }: Robots, robot: string): { nomme: boolean; regles: Regle[] } {
  const nom = robot.toLowerCase();
  const propres = groupes.filter((g) => g.agents.includes(nom));
  const retenus = propres.length > 0 ? propres : groupes.filter((g) => g.agents.includes("*"));
  return { nomme: propres.length > 0, regles: retenus.flatMap((g) => g.regles) };
}

export function peutLire(robots: Robots, robot: string, chemin: string): boolean {
  let retenue: Regle | null = null;
  for (const regle of reglesDe(robots, robot).regles) {
    if (!correspond(chemin, regle.chemin)) continue;
    const longueur = regle.chemin.length - (retenue?.chemin.length ?? -1);
    // À longueur égale, l'autorisation l'emporte.
    if (longueur > 0 || (longueur === 0 && regle.permet)) retenue = regle;
  }
  return retenue?.permet ?? true;
}
