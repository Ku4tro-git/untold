// Les visites venues des assistants d'IA, lues dans Google Analytics, et leur rapprochement avec les pages que les réponses citent.
// Tout se calcule ici, sans réseau, pour que chaque chiffre de l'onglet Performance ait son essai.

import { MOTEURS, type MoteurId } from "./moteurs.ts";
import type { AssistantId, LectureGa4, LectureGsc, PagePerformance, VuePerformance } from "./types.ts";
import { adresseSure, domaineDe } from "./urls.ts";

const JOUR = 86_400_000;
/** Des semaines entières : deux périodes qui n'ont pas les mêmes jours de week-end ne se comparent pas. */
export const DUREES = [28, 84] as const;
export type Duree = (typeof DUREES)[number];
/** Google complète ses chiffres pendant deux à trois jours. */
const RETARD = 3;
/** Premier jour pour lequel Search Console donne les affichages dans l'IA de Google. */
export const DEBUT_IA_GOOGLE = "2026-05-18";

/** Reconnaît un assistant à la source de la visite. Écrit pour RE2, le moteur d'expressions de Google, et pour JavaScript. */
const RECONNAITRE: ReadonlyArray<readonly [AssistantId, string]> = [
  ["chatgpt", "chatgpt|openai"],
  ["gemini", "gemini\\.google|^gemini$|bard\\.google"],
  ["claude", "claude\\.(ai|com)|^claude$|anthropic"],
  ["perplexity", "perplexity"],
  ["copilot", "copilot"],
  ["deepseek", "deepseek"],
  ["grok", "(^|\\.)grok\\.com|^grok$|(^|\\.)x\\.ai$"],
  ["mistral", "mistral\\.ai|^mistral$"],
];
export const SOURCES_IA = RECONNAITRE.map(([, motif]) => motif).join("|");
const MOTIFS = RECONNAITRE.map(([id, motif]) => [id, new RegExp(motif, "i")] as const);
/** Une source que Google range parmi les assistants sans que son nom nous soit connu va dans "autres". */
export const assistantDe = (source: string): AssistantId => MOTIFS.find(([, motif]) => motif.test(source))?.[0] ?? "autres";

const enDate = (t: number): string => new Date(t).toISOString().slice(0, 10);
export type Fenetre = { du: string; au: string; avantDu: string; avantAu: string };
export const fenetre = (jours: number, maintenant: number): Fenetre => fenetreJusqua(jours, enDate(maintenant - RETARD * JOUR));
/** La période qui finit ce jour-là, et celle d'avant, de même durée. */
export function fenetreJusqua(jours: number, au: string): Fenetre {
  const fin = Date.parse(au);
  return { du: enDate(fin - (jours - 1) * JOUR), au: enDate(fin), avantDu: enDate(fin - (2 * jours - 1) * JOUR), avantAu: enDate(fin - jours * JOUR) };
}
/** Tous les jours de la période, même ceux dont Google ne dit rien parce qu'il ne s'y est rien passé. */
export function joursDe(du: string, au: string): string[] {
  const jours: string[] = [];
  for (let t = Date.parse(du); t <= Date.parse(au); t += JOUR) jours.push(enDate(t));
  return jours;
}

/**
 * Une page sous une seule écriture : domaine sans "www.", chemin décodé, sans barre finale ni paramètres. Les réponses et
 * Search Console donnent une adresse entière, Analytics un domaine et un chemin.
 */
export function clePage(adresse: string): string | null {
  const url = adresseSure(adresse);
  if (!url) return null;
  let chemin = url.pathname;
  try { chemin = decodeURIComponent(chemin); } catch { /* Adresse mal encodée : on la garde telle quelle. */ }
  return `${domaineDe(url)}${chemin.replace(/\/+$/, "") || "/"}`;
}

export type PageCitee = { url: string; moteur: MoteurId; n: number };

/** Au-delà, les pages les moins reprises se taisent. */
export const PAGES_MAX = 100;

/** Réunit ce que disent les réponses suivies, l'IA de Google et Analytics d'une même page. */
export function croiser(citees: PageCitee[], gsc: LectureGsc | null, ga4: LectureGa4 | null): PagePerformance[] {
  const pages = new Map<string, PagePerformance>();
  const ouvrir = (adresse: string): PagePerformance | null => {
    const cle = clePage(adresse);
    if (!cle) return null;
    let page = pages.get(cle);
    if (!page) pages.set(cle, (page = { cle, url: adresse, citations: 0, moteurs: { chatgpt: 0, gemini: 0, claude: 0 }, affichages: 0, clics: 0, visites: 0, conversions: 0 }));
    return page;
  };
  for (const { url, moteur, n } of citees) {
    const page = ouvrir(url);
    if (page) { page.citations += n; page.moteurs[moteur] += n; }
  }
  for (const [url, affichages, clics] of gsc?.pages ?? []) {
    const page = ouvrir(url);
    if (page) { page.affichages += affichages; page.clics += clics; }
  }
  for (const [hote, chemin, visites, conversions] of ga4?.pages ?? []) {
    const page = ouvrir(`https://${hote}${chemin}`);
    if (page) { page.visites += visites; page.conversions += conversions; }
  }
  // Une visite pèse plus qu'une citation, et une citation plus qu'un affichage : c'est l'ordre dans lequel on veut les lire.
  return [...pages.values()].sort((a, b) => b.visites - a.visites || b.citations - a.citations || b.affichages - a.affichages || a.cle.localeCompare(b.cle)).slice(0, PAGES_MAX);
}

export const FILTRES_PAGES = ["toutes", "sans_visite", "hors_questions"] as const;
export type FiltrePages = (typeof FILTRES_PAGES)[number];
/**
 * "sans_visite" : une réponse suivie la cite, et Analytics ne voit personne en venir. "hors_questions" : des visites ou des affichages
 * arrivent d'une IA, alors qu'aucune réponse suivie ne la cite. Il manque sans doute une question. Une source non reliée ne prouve rien.
 */
export const dansFiltre = (p: PagePerformance, filtre: FiltrePages, v: Pick<VuePerformance, "ga4">): boolean =>
  filtre === "toutes" || (filtre === "sans_visite" ? v.ga4 !== null && p.citations > 0 && p.visites === 0 : p.citations === 0 && p.visites + p.affichages > 0);

/** Sous ce nombre de visites, une conversion de plus ou de moins change tout : pas de taux. */
export const VISITES_POUR_UN_TAUX = 50;

/** Regroupe des jours par semaines entières, la dernière finissant avec la période. */
export function parSemaine<T extends { jour: string; n: number }>(jours: T[]): Array<{ jour: string; fin: string; n: number }> {
  const semaines: Array<{ jour: string; fin: string; n: number }> = [];
  for (let i = jours.length % 7; i < jours.length; i += 7) {
    const lot = jours.slice(i, i + 7);
    semaines.push({ jour: lot[0]!.jour, fin: lot.at(-1)!.jour, n: lot.reduce((t, j) => t + j.n, 0) });
  }
  return semaines;
}

export const moteursDe = (p: PagePerformance): MoteurId[] => MOTEURS.filter((m) => p.moteurs[m] > 0);
