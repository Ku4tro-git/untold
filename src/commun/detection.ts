// Repère les marques suivies dans la réponse d'un moteur.
// Le même code tourne sur le serveur (pour compter) et dans l'interface (pour surligner).

import { RE_DOMAINE_NU, RE_MARQUEUR } from "./marqueurs.ts";

export type Marque = {
  id: string;
  nom: string;
  variantes: string[];
  domaines: string[];
  estClient: boolean;
  /** Vrai quand le nom est aussi un mot courant : "Orange" ne doit pas compter "orange". */
  casse: boolean;
};

export type Occurrence = { marqueId: string; debut: number; fin: number };

const EQUIVALENTS: Record<string, string> = {
  "œ": "oe", "Œ": "OE", "æ": "ae", "Æ": "AE", "ß": "ss",
  "’": "'", "‘": "'", "ʼ": "'", "`": "'", "´": "'",
  "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "−": "-",
};

/** Retire les accents et unifie apostrophes, tirets et espaces, en gardant la position d'origine. */
export function aplatir(texte: string): { plat: string; origine: number[] } {
  let plat = "";
  const origine: number[] = [];
  for (let i = 0; i < texte.length; ) {
    const code = texte.codePointAt(i)!;
    const caractere = String.fromCodePoint(code);
    let forme = caractere;
    if (code > 127) {
      forme = EQUIVALENTS[caractere] ?? (/\s/.test(caractere) ? " " : caractere.normalize("NFD").replace(/[\u0300-\u036F]+/g, ""));
    }
    for (let j = 0; j < forme.length; j++) origine.push(i);
    plat += forme;
    i += caractere.length;
  }
  origine.push(texte.length);
  return { plat, origine };
}

const echapper = (texte: string): string => texte.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** "Dupont & Fils" reconnaît aussi "Dupont et Fils", "Saint-Gobain" reconnaît "Saint Gobain". */
function motifDe(nom: string): string {
  return aplatir(nom.trim()).plat
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((mot) => (/^(&|et|and)$/i.test(mot) ? "(?:&|et|and)" : echapper(mot)))
    .join("[\\s-]+");
}

type Motif = { marqueId: string; expression: RegExp };

const compiles = new WeakMap<Marque[], Motif[]>();

function preparer(marques: Marque[]): Motif[] {
  const deja = compiles.get(marques);
  if (deja) return deja;
  const motifs = marques.flatMap((marque) => {
    const formes = [marque.nom, ...marque.variantes]
      .filter((forme) => forme.trim().length >= 2)
      .sort((a, b) => b.length - a.length)
      .map(motifDe)
      .filter(Boolean);
    return formes.length > 0 ? [{ marqueId: marque.id, expression: new RegExp(formes.join("|"), marque.casse ? "g" : "gi") }] : [];
  });
  compiles.set(marques, motifs);
  return motifs;
}

/** Lettre ou chiffre, quel que soit l'alphabet à casse. Bien moins coûteux que \p{L} à compiler. */
export const estLettre = (c: string | undefined): boolean =>
  c !== undefined && ((c >= "0" && c <= "9") || c.toLowerCase() !== c.toUpperCase());

/** Un trait d'union collé à une lettre prolonge le nom : "Dupont" n'est pas "Dupont-Martin". */
export const estIsole = (texte: string, debut: number, fin: number): boolean =>
  !estLettre(texte[debut - 1]) && !(texte[debut - 1] === "-" && estLettre(texte[debut - 2]))
  && !estLettre(texte[fin]) && !(texte[fin] === "-" && estLettre(texte[fin + 1]));

const RE_ADRESSE = /https?:\/\/[^\s<>"')\]]+/gi;

type Lisible = { lisible: string; origine: number[] };
let derniere: (Lisible & { texte: string }) | null = null;

/**
 * Le texte sans accents, où adresses et renvois laissent la place à des espaces. Le résultat est gardé
 * pour le texte suivant s'il est le même : une réponse est lue deux fois, pour les marques suivies puis
 * pour les autres.
 */
export function rendreLisible(texte: string): Lisible {
  if (derniere?.texte === texte) return derniere;
  const { plat, origine } = aplatir(texte);
  const vide = (morceau: string): string => " ".repeat(morceau.length);
  derniere = { texte, origine, lisible: plat.replace(RE_ADRESSE, vide).replace(RE_DOMAINE_NU, vide).replace(RE_MARQUEUR, vide) };
  return derniere;
}

/** Toutes les occurrences, triées par position. Un nom contenu dans un nom suivi plus long est ignoré. */
export function trouver(texte: string, marques: Marque[]): Occurrence[] {
  const { lisible, origine } = rendreLisible(texte);
  const brutes: Array<{ marqueId: string; debut: number; fin: number }> = [];
  for (const { marqueId, expression } of preparer(marques)) {
    expression.lastIndex = 0;
    for (let trouve = expression.exec(lisible); trouve; trouve = expression.exec(lisible)) {
      const fin = trouve.index + trouve[0].length;
      if (estIsole(lisible, trouve.index, fin)) brutes.push({ marqueId, debut: trouve.index, fin });
      else expression.lastIndex = trouve.index + 1;
    }
  }
  brutes.sort((a, b) => a.debut - b.debut || b.fin - a.fin);
  const retenues: Occurrence[] = [];
  let limite = -1;
  for (const { marqueId, debut, fin } of brutes) {
    if (debut < limite) continue;
    limite = fin;
    retenues.push({ marqueId, debut: origine[debut]!, fin: origine[fin]! });
  }
  return retenues;
}

export type Classement = Array<{ marqueId: string; rang: number; occurrences: number }>;

/** Range les marques par ordre d'apparition et compte leurs occurrences. */
export function classer(occurrences: Occurrence[]): Classement {
  const classement: Classement = [];
  for (const { marqueId } of occurrences) {
    const deja = classement.find((ligne) => ligne.marqueId === marqueId);
    if (deja) deja.occurrences += 1;
    else classement.push({ marqueId, rang: classement.length + 1, occurrences: 1 });
  }
  return classement;
}

const nettoyerExtrait = (texte: string): string =>
  texte.replace(RE_MARQUEUR, "").replaceAll("\u2060", "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>|]+/g, " ").replace(/\s+/g, " ").replace(/ (?=[,.)](?:\s|$))/g, "").trim().replace(/^(?:[-\u2022]|\d{1,2}[.)]) /, "");

/** La phrase où la marque apparaît, sans mise en forme, coupée proprement si elle est longue. */
export function extraire(texte: string, occurrence: Occurrence, portee = 150): string {
  const avant = texte.slice(Math.max(0, occurrence.debut - portee), occurrence.debut);
  const apres = texte.slice(occurrence.fin, occurrence.fin + portee);
  const finPrecedente = Math.max(avant.lastIndexOf("\n"), ...[". ", "! ", "? "].map((s) => avant.lastIndexOf(s) + (avant.includes(s) ? 1 : 0)));
  const debutPhrase = finPrecedente >= 0 ? finPrecedente + 1 : 0;
  const coupeAvant = finPrecedente < 0 && occurrence.debut > portee;
  const finSuivante = apres.search(/\n|[.!?](\s|$|\uE000)/);
  const coupeApres = finSuivante < 0 && occurrence.fin + portee < texte.length;
  const suite = finSuivante >= 0 ? apres.slice(0, finSuivante + 1) : apres;
  const phrase = nettoyerExtrait(avant.slice(debutPhrase) + texte.slice(occurrence.debut, occurrence.fin) + suite);
  return `${coupeAvant ? "… " : ""}${phrase}${coupeApres ? " …" : ""}`;
}
