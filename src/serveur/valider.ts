// Lecture stricte des données reçues : un champ inconnu, absent ou mal formé est refusé.
import { normaliserEmail } from "../commun/mot-de-passe.ts";
import { Refus } from "./refus.ts";

export type Lecteur<T> = (valeur: unknown, champ: string) => T;
export type Type<L> = L extends Lecteur<infer T> ? T : never;

const refuser = (champ: string, attendu: string): never => {
  throw new Refus(422, "saisie", `${champ} : ${attendu}`);
};

/** Texte sur une ligne, débarrassé des caractères de contrôle et des inversions de sens d'écriture. */
export const texte = (min: number, max: number): Lecteur<string> => (valeur, champ) => {
  if (typeof valeur !== "string") return refuser(champ, "texte attendu");
  const propre = valeur.normalize("NFC").replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uE000-\uF8FF]/g, " ").replace(/\s+/g, " ").trim();
  if (propre.length < min) return refuser(champ, min === 1 ? "champ à remplir" : `au moins ${min} caractères`);
  if (propre.length > max) return refuser(champ, `${max} caractères au maximum`);
  return propre;
};

/** Texte long, sur plusieurs lignes. */
export const texteLong = (min: number, max: number): Lecteur<string> => (valeur, champ) => {
  if (typeof valeur !== "string") return refuser(champ, "texte attendu");
  const propre = valeur.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069\uE000-\uF8FF]/g, "").trim();
  if (propre.length < min) return refuser(champ, `au moins ${min} caractères`);
  if (propre.length > max) return refuser(champ, `${max} caractères au maximum`);
  return propre;
};

/** Jeton, identifiant ou empreinte : seulement des caractères attendus. */
export const jeton = (min: number, max: number): Lecteur<string> => (valeur, champ) =>
  typeof valeur === "string" && valeur.length >= min && valeur.length <= max && /^[A-Za-z0-9_-]+$/.test(valeur)
    ? valeur : refuser(champ, "valeur non reconnue");

export const entier = (min: number, max: number): Lecteur<number> => (valeur, champ) =>
  Number.isInteger(valeur) && (valeur as number) >= min && (valeur as number) <= max
    ? (valeur as number) : refuser(champ, `nombre entier entre ${min} et ${max}`);

export const decimal = (min: number, max: number): Lecteur<number> => (valeur, champ) =>
  typeof valeur === "number" && Number.isFinite(valeur) && valeur >= min && valeur <= max
    ? valeur : refuser(champ, `nombre entre ${min} et ${max}`);

export const booleen: Lecteur<boolean> = (valeur, champ) =>
  typeof valeur === "boolean" ? valeur : refuser(champ, "oui ou non attendu");

export const choix = <const T extends readonly string[]>(options: T): Lecteur<T[number]> => (valeur, champ) =>
  options.includes(valeur as string) ? (valeur as T[number]) : refuser(champ, "choix non reconnu");

export const liste = <T>(lecteur: Lecteur<T>, min: number, max: number): Lecteur<T[]> => (valeur, champ) => {
  if (!Array.isArray(valeur)) return refuser(champ, "liste attendue");
  if (valeur.length < min) return refuser(champ, `au moins ${min} élément${min > 1 ? "s" : ""}`);
  if (valeur.length > max) return refuser(champ, `${max} éléments au maximum`);
  return valeur.map((element) => lecteur(element, champ));
};

export const nullable = <T>(lecteur: Lecteur<T>): Lecteur<T | null> => (valeur, champ) =>
  valeur === null || valeur === "" ? null : lecteur(valeur, champ);

/** Adresse e-mail, mise sous une seule forme. */
export const email: Lecteur<string> = (valeur, champ) => {
  const propre = normaliserEmail(texte(5, 120)(valeur, champ));
  return /^[^\s@<>"(),:;]{1,64}@[^\s@.<>"(),:;]+(\.[^\s@.<>"(),:;]+)+$/.test(propre) ? propre : refuser(champ, "adresse e-mail attendue, par exemple camille@monagence.fr");
};

/** Transforme une valeur déjà lue, ou la refuse quand la transformation rend null. */
export const puis = <T, U>(lecteur: Lecteur<T>, transformer: (valeur: T) => U | null, attendu: string): Lecteur<U> => (valeur, champ) =>
  transformer(lecteur(valeur, champ)) ?? refuser(champ, attendu);

type Formes = Record<string, { nom: string; lire: Lecteur<unknown>; facultatif?: true }>;
type Lu<F extends Formes> =
  { [K in keyof F as F[K] extends { facultatif: true } ? never : K]: Type<F[K]["lire"]> }
  & { [K in keyof F as F[K] extends { facultatif: true } ? K : never]?: Type<F[K]["lire"]> };

/** Objet dont chaque champ est déclaré. Le nom sert dans le message d'erreur. */
export const objet = <const F extends Formes>(formes: F): Lecteur<Lu<F>> => (valeur, champ) => {
  if (typeof valeur !== "object" || valeur === null || Array.isArray(valeur)) return refuser(champ, "données non reconnues");
  const recu = valeur as Record<string, unknown>;
  for (const cle of Object.keys(recu)) if (!Object.hasOwn(formes, cle)) return refuser(champ, "champ non prévu");
  const lu: Record<string, unknown> = {};
  for (const [cle, forme] of Object.entries(formes)) {
    if (recu[cle] === undefined) {
      if (forme.facultatif) continue;
      return refuser(forme.nom, "champ manquant");
    }
    lu[cle] = forme.lire(recu[cle], forme.nom);
  }
  return lu as Lu<F>;
};

/** Données opaques transmises à une bibliothèque qui les vérifie elle-même, bornées en taille. */
export const opaque = (max: number): Lecteur<Record<string, unknown>> => (valeur, champ) =>
  typeof valeur === "object" && valeur !== null && !Array.isArray(valeur) && JSON.stringify(valeur).length <= max
    ? (valeur as Record<string, unknown>) : refuser(champ, "données non reconnues");
