import { marge } from "../commun/statistiques.ts";
import type { Mesure } from "../commun/types.ts";

const FINE = /\u202F/g;
const entiers = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const decimales = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const centimes = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const nombre = (n: number): string => entiers.format(n).replace(FINE, "\u00A0");
export const decimal = (n: number): string => decimales.format(n);
/** "1", "2,3" : une place moyenne qui tombe juste s'écrit sans décimale. */
export const rang = (n: number): string => (Number.isInteger(n) ? String(n) : decimal(n));
export const argent = (dollars: number): string =>
  dollars > 0 && dollars < 0.005 ? "moins de 0,01\u00A0$" : `${centimes.format(dollars).replace(FINE, "\u00A0")}\u00A0$`;

/** Une part qui existe ne s'écrit jamais "0 %", ni une part incomplète "100 %". */
export const taux = (partie: number, total: number): string => {
  if (total <= 0) return "n. d.";
  const part = Math.round((partie / total) * 100);
  return partie > 0 && part === 0 ? "<\u00A01\u00A0%" : partie < total && part === 100 ? ">\u00A099\u00A0%" : `${part}\u00A0%`;
};
/** Bornes entre lesquelles se tient le vrai taux, 95 fois sur 100 : "30 à 52 %". */
export const fourchette = (partie: number, total: number): string => {
  const [bas, haut] = marge(partie, total);
  return `${Math.round(bas * 100)} à ${Math.round(haut * 100)}\u00A0%`;
};

/** Espace insécable devant la ponctuation double : le point d'interrogation ne passe pas seul à la ligne. */
export const typo = (texte: string): string => texte.replace(/ ([?!:;%€$])/g, "\u00A0$1");

/** Ferme une phrase, sauf si un mois abrégé l'a déjà fait : "le 21 déc." */
export const clore = (phrase: string): string => (phrase.endsWith(".") ? phrase : `${phrase}.`);

/** "1 réponse", "12 réponses". Le pluriel irrégulier se donne en entier. */
export const compter = (n: number, singulier: string, pluriel = `${singulier}s`): string => `${nombre(n)}\u00A0${n < 2 ? singulier : pluriel}`;

const jour = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });
const jourAnnee = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" });
const jourLong = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const jourPlein = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });
const heure = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
const moisLong = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const moisCourt = new Intl.DateTimeFormat("fr-FR", { month: "short", timeZone: "UTC" });

/** Le jour et son mois ne se séparent pas en fin de ligne. */
const souder = (date: string): string => date.replace(/(\d) /g, "$1\u00A0");
export const dateCourte = (t: number): string => souder((Date.now() - t > 300 * 86_400_000 ? jourAnnee : jour).format(t));
/** "2026-12-08", tel que Google écrit un jour. Lu à midi pour rester le même jour dans tous les fuseaux d'Europe et d'Amérique. */
export const jourCourt = (iso: string): string => dateCourte(Date.parse(`${iso}T12:00:00Z`));
export const dateLongue = (t: number): string => souder(jourLong.format(t));
/** Sans abréviation : à employer en fin de phrase, où "déc." ferait double point. */
export const datePleine = (t: number): string => souder(jourPlein.format(t));
export const heureSeule = (t: number): string => heure.format(t);
export const dateHeure = (t: number): string => `${dateCourte(t)} à ${heure.format(t)}`;
export const nomDuMois = (mois: string, court = false): string => (court ? moisCourt : moisLong).format(Date.parse(`${mois}-01T00:00:00Z`));

export const phraseCase = (moteur: string, c: Mesure): string =>
  c.n === 0 ? `${moteur} : pas encore de réponse`
    : `${moteur} : nommé dans ${c.nomme} ${c.nomme > 1 ? "réponses" : "réponse"} sur ${c.n}, ${c.citables > 0 ? `site cité dans ${c.cite}` : "sans recherche web"}`;

/** "Gemini", "Gemini et Claude", "ChatGPT, Gemini et Claude". */
export const enumerer = (noms: string[]): string => (noms.length < 2 ? noms.join("") : `${noms.slice(0, -1).join(", ")} et ${noms.at(-1)}`);
