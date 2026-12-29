// Tout ce qui touche aux adresses : lecture, nettoyage, appartenance à une marque.
// Une adresse vient d'un moteur ou d'une saisie : elle n'est jamais considérée comme sûre.

const PARAMETRES_DE_SUIVI = /^(utm_|gclid$|fbclid$|msclkid$|mc_eid$|srsltid$)/i;

/** Renvoie l'adresse si elle est en http ou https, sinon null (javascript:, data:, etc.). */
export function adresseSure(brute: unknown): URL | null {
  if (typeof brute !== "string" || brute.length > 4000) return null;
  try {
    const url = new URL(brute);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

/** Retire les paramètres de suivi et l'ancre, pour que deux liens vers la même page se confondent. */
export function nettoyerAdresse(url: URL): string {
  const propre = new URL(url.href);
  for (const cle of [...propre.searchParams.keys()]) {
    if (PARAMETRES_DE_SUIVI.test(cle)) propre.searchParams.delete(cle);
  }
  propre.hash = "";
  return propre.href.slice(0, 600);
}

export const domaineDe = (url: URL): string => url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");

/** Accepte "exemple.fr", "www.exemple.fr" ou une adresse complète. Renvoie le domaine nu ou null. */
export function lireDomaine(saisie: string): string | null {
  const texte = saisie.trim().toLowerCase();
  if (!texte || /\s/.test(texte)) return null;
  const url = adresseSure(/^[a-z]+:\/\//.test(texte) ? texte : `https://${texte}`);
  if (!url || url.port) return null;
  const domaine = domaineDe(url);
  if (domaine.length > 253 || !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(domaine)) return null;
  return domaine;
}

/**
 * Site d'une marque, saisi à la main. Une adresse de page est refusée : une fiche Facebook ou
 * PagesJaunes attribuerait à la marque toutes les pages de ces sites.
 */
export function lireSite(saisie: string): string | null {
  const domaine = lireDomaine(saisie);
  if (!domaine) return null;
  return /^([a-z]+:\/\/)?[^/?#]+\/?$/i.test(saisie.trim()) ? domaine : null;
}

/** Vrai pour le domaine lui-même et ses sous-domaines, faux pour les sosies ("nondupont.fr"). */
export const appartientA = (domaine: string, reference: string): boolean =>
  domaine === reference || domaine.endsWith(`.${reference}`);
