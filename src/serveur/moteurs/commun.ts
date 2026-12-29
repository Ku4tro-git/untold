import type { MoteurId, ReglageMoteur } from "../../commun/moteurs.ts";
import { domaineNu, marquer } from "../../commun/marqueurs.ts";
import { adresseSure, domaineDe, lireDomaine, nettoyerAdresse } from "../../commun/urls.ts";

export type Lieu = { pays: string; ville: string | null; region: string | null; fuseau: string };

export type SourceBrute = {
  /** Numéro affiché dans le texte, de 1 à n. */
  n: number;
  /** Adresse nettoyée. */
  u: string;
  /** Domaine sans "www.". Vide quand Google ne le communique pas. */
  d: string;
  /** Titre donné par le moteur. */
  t: string;
  /** Vrai : la réponse cite la page. Faux : le moteur l'a seulement consultée. */
  c: boolean;
};

/** Ce que le fournisseur facture. */
export type Usage = { jetonsEntree: number; jetonsSortie: number; recherches: number };

export type Lecture = Usage & {
  texte: string;
  sources: SourceBrute[];
  requetes: string[];
  tronquee: boolean;
  modele: string;
};

/** Une réponse au format JSON, limitée à ce schéma. */
export type Forme = { nom: string; schema: Objet; sortieMax: number };
export type Demande = { question: string; lieu: Lieu; reglage: ReglageMoteur; cle: string; forme?: Forme };

export interface Moteur {
  id: MoteurId;
  /** Requête HTTP à envoyer. L'hôte est écrit en dur : une clé ne part jamais ailleurs. */
  preparer(demande: Demande): { url: string; entetes: Record<string, string>; corps: unknown };
  /** Lit la réponse du fournisseur. Lève une ErreurMoteur si elle est inexploitable. */
  lire(json: unknown, demande: Demande): Lecture;
  /** Consommation déclarée, lisible même quand la réponse ne l'est pas. */
  usage(json: unknown): Usage;
  /** Requête gratuite qui dit seulement si la clé est acceptée. */
  verifier(cle: string): { url: string; entetes: Record<string, string> };
}

export type CodeErreur =
  | "cle_refusee" | "credit_epuise" | "debit" | "indisponible" | "delai" | "region"
  | "modele" | "requete" | "vide" | "refus" | "recherche_coupee" | "perdue";

/** Ce que l'on fait d'une erreur : réessayer plus tard, abandonner la réponse, ou arrêter ce moteur. */
const SUITES: Record<CodeErreur, "reessayer" | "abandonner" | "arreter"> = {
  debit: "reessayer", indisponible: "reessayer", delai: "reessayer", region: "reessayer", vide: "reessayer",
  requete: "abandonner", refus: "abandonner", perdue: "abandonner",
  cle_refusee: "arreter", credit_epuise: "arreter", modele: "arreter", recherche_coupee: "arreter",
};

export class ErreurMoteur extends Error {
  readonly code: CodeErreur;
  readonly detail: string;
  readonly attendre: number;
  /** Vrai quand le fournisseur a sans doute facturé l'appel malgré l'échec : il compte alors dans la dépense. */
  facturee: boolean;
  /** Consommation déclarée, si la réponse a pu être reçue. Sinon le montant réservé fait foi. */
  usage: Usage | null = null;
  constructor(code: CodeErreur, detail = "", attendre = 0) {
    super(code);
    this.code = code;
    this.detail = expurger(detail);
    this.attendre = attendre;
    this.facturee = code === "delai";
  }
  get suite(): "reessayer" | "abandonner" | "arreter" {
    return SUITES[this.code];
  }
}

/** Certains fournisseurs recopient un morceau de clé dans leurs messages d'erreur. */
export const expurger = (texte: string): string =>
  texte
    .replace(/\b(sk|pk|rk)-[A-Za-z0-9_*.-]{4,}/g, "[clé masquée]")
    .replace(/\bAIza[A-Za-z0-9_*-]{4,}/g, "[clé masquée]")
    .replace(/\bAQ\.[A-Za-z0-9_*-]{4,}/g, "[clé masquée]")
    .replace(/[A-Za-z0-9_-]{40,}/g, "[masqué]")
    .replace(/\s+/g, " ")
    .slice(0, 240);

export type Objet = Record<string, unknown>;
export const objet = (valeur: unknown): Objet => (typeof valeur === "object" && valeur !== null && !Array.isArray(valeur) ? (valeur as Objet) : {});
export const liste = (valeur: unknown): unknown[] => (Array.isArray(valeur) ? valeur : []);
export const texteDe = (valeur: unknown): string => (typeof valeur === "string" ? valeur : "");
export const nombreDe = (valeur: unknown): number => (typeof valeur === "number" && Number.isFinite(valeur) && valeur > 0 ? Math.round(valeur) : 0);

/** Numérote les sources au fil de la lecture, sans doublon et sans adresse douteuse. */
export class Carnet {
  readonly sources: SourceBrute[] = [];
  noter(adresse: unknown, titre: unknown, citee: boolean, domaine?: string): number | null {
    const url = adresseSure(adresse);
    if (!url) return null;
    const u = nettoyerAdresse(url);
    const deja = this.sources.find((source) => source.u === u);
    if (deja) {
      if (citee) deja.c = true;
      if (!deja.t) deja.t = texteDe(titre).slice(0, 160);
      return deja.n;
    }
    if (this.sources.length >= 40) return null;
    const n = this.sources.length + 1;
    const hote = domaineDe(url);
    this.sources.push({ n, u, d: domaine ?? (hote === "vertexaisearch.cloud.google.com" ? "" : hote), t: texteDe(titre).replace(/\s+/g, " ").trim().slice(0, 160), c: citee });
    return n;
  }
}

export const requetesPropres = (brutes: unknown[]): string[] =>
  [...new Set(brutes.map((r) => texteDe(r).replace(/\s+/g, " ").trim().slice(0, 200)).filter(Boolean))].slice(0, 12);

const ADRESSE = "https?:\\/\\/(?:[^\\s()<>\"]|\\([^\\s()<>\"]*\\))+";
// Le libellé admet un crochet imbriqué, pour "[[1]](https://exemple.fr)". Les motifs restent linéaires :
// un moteur qui s'emballe peut écrire des milliers d'espaces ou de crochets à la suite.
const LIEN = `\\[((?:[^\\[\\]\\n]|\\[[^\\[\\]\\n]*\\]){1,300})\\]\\((${ADRESSE})(?:\\s+"[^"\\n]*")?\\)`;
const GROUPE_DE_LIENS = new RegExp(`(?<!\\s)\\s*\\((\\s*${LIEN}(?:[\\s,;]*${LIEN})*\\s*)\\)`, "g");
const LIENS = new RegExp(LIEN, "g");
const ADRESSES_NUES = new RegExp(`<?(${ADRESSE})>?`, "g");
/** "[1]" ou "[[1]]" : un numéro de source, que notre propre renvoi remplace. */
const NUMERO = /^\[?\d{1,3}\]?$/;

/**
 * Remplace les liens de la prose par des renvois numérotés, pour ne compter que ce qui est écrit :
 *   "bon choix ([exemple.fr](https://exemple.fr/a))"  donne  "bon choix[1]"
 *   "voir [Maison Aubrelin](https://exemple.fr)"       donne  "voir Maison Aubrelin[1]"
 */
export function reprendreLiens(texte: string, carnet: Carnet): string {
  const renvoi = (adresse: string, libelle: string): string => {
    const n = carnet.noter(adresse, NUMERO.test(libelle) || lireDomaine(libelle) ? "" : libelle, true);
    return n === null ? "" : marquer(n);
  };
  return texte
    .replace(GROUPE_DE_LIENS, (entier, interieur: string) => {
      const liens = [...interieur.matchAll(LIENS)];
      if (!liens.every((lien) => NUMERO.test(lien[1]!) || lireDomaine(lien[1]!))) return entier;
      return liens.map((lien) => renvoi(lien[2]!, lien[1]!)).join("");
    })
    .replace(LIENS, (_, libelle: string, adresse: string) => (NUMERO.test(libelle) ? renvoi(adresse, "") : libelle + renvoi(adresse, libelle)))
    .replace(ADRESSES_NUES, (_, adresse: string) => {
      const ponctuation = /[.,;:!?]+$/.exec(adresse)?.[0] ?? "";
      const url = adresseSure(adresse.slice(0, adresse.length - ponctuation.length));
      return url ? domaineNu(domaineDe(url)) + renvoi(url.href, "") + ponctuation : "";
    })
    .replace(/[^\S\n]{20,}/g, " ").replace(/\n{4,}/g, "\n\n");
}
