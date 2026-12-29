// Textes et petits calculs du jeu, côté écran. La règle elle-même est dans commun/jeu.ts.

import { palierDe, positionDe, rejouer, type GenreMission, type GenreTrophee } from "../commun/jeu.ts";
import { FICHES, MOTEURS, type MoteurId } from "../commun/moteurs.ts";
import type { CaseTerrain, Manche, Piste, Trophee } from "../commun/types.ts";
import type { Avancee } from "./composants/trace.tsx";
import { compter, enumerer, nombre, typo } from "./format.ts";

const nommerMoteurs = (moteurs: MoteurId[]): string => (moteurs.length === MOTEURS.length ? "les trois moteurs" : enumerer(moteurs.map((m) => FICHES[m].nom)));

/** Avancée de chaque moteur. `recul` : nombre de manches dont on remonte, pour montrer d'où l'on vient. */
export function avancer(cases: CaseTerrain[], recul = 0): Avancee {
  const avancee: Avancee = {};
  for (const m of MOTEURS) {
    const siennes = cases.filter((c) => c.moteur === m).map((c) => (recul > 0 ? c.passe.slice(0, -recul) : c.passe));
    if (siennes.length === 0) continue;
    avancee[m] = {
      cases: siennes.length, tenues: siennes.filter((p) => rejouer(p).at(-1) === true).length,
      aConfirmer: siennes.filter((p) => p !== "" && positionDe(p) === "a_confirmer").length,
    };
  }
  return avancee;
}

/** "3 cases gagnées, 1 perdue". Un relevé sans changement se dit aussi. "Prise" se garde pour un concurrent. */
export function raconterManche({ prises, perdues }: Manche): string {
  if (prises === 0 && perdues === 0) return "aucune case n'a changé de main";
  return [prises > 0 ? compter(prises, "case gagnée", "cases gagnées") : "", perdues > 0 ? (prises > 0 ? `${nombre(perdues)}\u00A0${perdues < 2 ? "perdue" : "perdues"}` : compter(perdues, "case perdue", "cases perdues")) : ""].filter(Boolean).join(", ");
}

/** Ce que le prochain relevé peut décider. Vide quand rien n'attend. */
export const enjeux = ({ aConfirmer, aDefendre }: Manche): string =>
  enumerer([aConfirmer > 0 ? `${compter(aConfirmer, "case")} à confirmer` : "", aDefendre > 0 ? `${aConfirmer > 0 ? nombre(aDefendre) : compter(aDefendre, "case")} à défendre` : ""].filter(Boolean));

export const phrasePalier = ({ tenues, cases }: Manche): string => {
  const { nom, suivant } = palierDe(tenues, cases);
  return suivant ? `Palier ${nom}. Il manque ${compter(suivant.manque, "case")} pour ${suivant.nom}.` : `Palier ${nom}, le dernier.`;
};

/** `unite` : ce que compte la progression vers le trophée, au pluriel. */
export const TROPHEES: Record<GenreTrophee, { nom: string; condition: string; unite?: string }> = {
  premier_mot: { nom: "Premier mot", condition: "Un moteur nomme la marque pour la première fois" },
  premiere_source: { nom: "Première source", condition: "Une réponse cite son site" },
  trois_voix: { nom: "Trois voix", condition: "Les trois moteurs la nomment dans un même relevé", unite: "moteurs" },
  seul_en_scene: { nom: "Seul en scène", condition: "Une réponse la nomme sans aucune autre marque suivie" },
  carton_plein: { nom: "Carton plein", condition: "Nommée dans toutes les réponses à une question, chez tous les moteurs, deux relevés de suite", unite: "cases pleines" },
  renversement: { nom: "Renversement", condition: "Une case prise par un concurrent passe à la marque et s'y confirme" },
  cinq_de_suite: { nom: "Cinq de suite", condition: "Une même case menée cinq relevés d'affilée", unite: "relevés" },
  devant: { nom: "Devant un concurrent", condition: "Nommée plus souvent que lui deux relevés de suite, avec un écart trop grand pour tenir au hasard" },
  theme: { nom: "Catégorie complète", condition: "Toutes les cases d'une catégorie acquises", unite: "cases" },
  moitie: { nom: "La moitié du terrain", condition: "Une case sur deux acquise", unite: "cases" },
  portes_ouvertes: { nom: "Portes ouvertes", condition: "Le site laisse entrer les robots de réponse des trois moteurs", unite: "robots" },
  mission: { nom: "Mission accomplie", condition: "Une première mission gagnée" },
};
export const nommerTrophee = ({ genre, sujet }: Pick<Trophee, "genre" | "sujet">): string =>
  (genre === "devant" && sujet ? `Devant ${sujet}` : genre === "theme" && sujet ? `${sujet} au complet` : TROPHEES[genre].nom);

export const GENRES: Record<GenreMission, string> = { question: "Questions", site: "Sites", page: "Pages", acces: "Accès" };
const chemin = (url: string): string => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

/** Le titre d'une mission proposée. Il sert de titre par défaut, que l'on peut changer. */
export function intituler(p: Pick<Piste, "genre" | "question" | "domaine" | "url" | "robots" | "moteurs">): string {
  if (p.genre === "question") return typo(p.question?.texte ?? "");
  if (p.genre === "site") return `Être présent sur ${p.domaine}`;
  if (p.genre === "page") return `Faire citer ${chemin(p.url ?? "")}`;
  return `Laisser entrer ${enumerer(p.robots)}`;
}

/** Pourquoi cette piste, en une phrase tirée du dernier relevé. */
export function justifier(p: Piste): string {
  const noms = enumerer(p.marques.map((m) => `${m.nom} (${m.n})`));
  const chez = nommerMoteurs(p.moteurs);
  if (p.genre === "question") return `Marque nommée dans ${compter(p.k, "réponse")} sur ${nombre(p.n)}${noms ? `, ${noms} à sa place` : ", et aucun concurrent suivi ne s'impose"}. À\u00A0prendre chez ${chez}.`;
  if (p.genre === "site") return `Cité dans ${compter(p.n, "réponse")}, ${p.k === 0 ? "aucune ne nomme" : `dont ${nombre(p.k)} ${p.k < 2 ? "nomme" : "nomment"}`} la marque${noms ? `. Avec ${noms}` : ""}.`;
  if (p.genre === "page") return `Ouverte dans ${compter(p.n, "réponse")}, ${p.k === 0 ? "jamais citée" : `citée dans ${nombre(p.k)}`}, chez ${chez}.`;
  return `${chez} ne peut pas s'appuyer sur les pages du site : robots.txt le lui interdit.`;
}

/** Ce que l'on peut faire, sans promesse : la mesure dira si cela a compté. */
export function conseiller(p: Piste): string[] {
  if (p.genre === "question") {
    return [
      "Lire les réponses qui nomment quelqu'un d'autre, et noter ce qu'elles disent de lui",
      "Publier ou compléter la page du site qui répond à cette question, avec les mêmes mots qu'elle",
      ...(p.sites.length > 0 ? [`Se rendre visible sur ${enumerer(p.sites.map((s) => s.domaine))}, ${p.sites.length < 2 ? "cité" : "cités"} dans ces réponses`] : []),
    ];
  }
  if (p.genre === "site") return ["Ouvrir la page que les moteurs citent, et regarder qui y figure et comment on y entre", "Demander une fiche, un avis ou un article, avec l'adresse exacte du site et le nom écrit comme dans la fiche"];
  if (p.genre === "page") return ["Relire la page avec la question posée en tête : la réponse doit s'y trouver en toutes lettres", "Vérifier le prix, le lieu, la date et le nom de la marque, écrits dans le texte et pas dans une image"];
  return ["Retirer de robots.txt l'interdiction faite à ces robots", "Relancer ensuite la vérification dans l'onglet Accès des IA, qui ne coûte rien"];
}

/** Dernière manche déjà vue sur cet appareil, site par site. Sans stockage, chaque visite montre le dernier relevé comme nouveau. */
const CLE = "untold-manches";
const lireVues = (): Record<string, string> => {
  try {
    const lu: unknown = JSON.parse(localStorage.getItem(CLE) ?? "{}");
    return typeof lu === "object" && lu !== null ? (lu as Record<string, string>) : {};
  } catch {
    return {};
  }
};
export const dejaVue = (site: string, releve: string): boolean => lireVues()[site] === releve;
export function noterVue(site: string, releve: string): void {
  try {
    localStorage.setItem(CLE, JSON.stringify({ ...lireVues(), [site]: releve }));
  } catch { /* Stockage indisponible : le dévoilement se rejouera à la prochaine visite. */ }
}
