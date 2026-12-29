// Les renvois vers les sources sont posés dans le texte avec deux caractères à usage privé
// (U+E000 et U+E001) qui encadrent le numéro de la source. Le texte d'un moteur ne peut pas
// en contenir : `assainir` les retire avant toute analyse.

const OUVRE = "\uE000";
const FERME = "\uE001";

export const RE_MARQUEUR = /\uE000(\d{1,3})\uE001/g;

/**
 * Une adresse nue écrite dans la réponse est réduite à son domaine, précédé d'un caractère invisible.
 * On la lit donc, mais "dupont.fr" posé là en source ne compte pas comme une mention de Dupont.
 */
export const domaineNu = (domaine: string): string => `\u2060${domaine}`;
export const RE_DOMAINE_NU = /\u2060[^\s\uE000]+/g;

export const marquer = (numero: number): string => `${OUVRE}${numero}${FERME}`;

export const assainir = (texte: string): string =>
  texte.replace(/[\uE000-\uF8FF\u2060]/g, "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");

export const retirerMarqueurs = (texte: string): string => texte.replace(RE_MARQUEUR, "");

/** Découpe un texte en alternant passages et numéros de source. */
export function decouper(texte: string): Array<{ texte: string } | { source: number }> {
  const morceaux: Array<{ texte: string } | { source: number }> = [];
  let position = 0;
  for (const trouve of texte.matchAll(RE_MARQUEUR)) {
    if (trouve.index > position) morceaux.push({ texte: texte.slice(position, trouve.index) });
    morceaux.push({ source: Number(trouve[1]) });
    position = trouve.index + trouve[0].length;
  }
  if (position < texte.length) morceaux.push({ texte: texte.slice(position) });
  return morceaux;
}
