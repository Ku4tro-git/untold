import type { Env } from "../env.ts";
import { Refus } from "../refus.ts";

const LOCAL = new Set(["localhost", "127.0.0.1"]);

/** Adresse de l'interface, d'où viennent toutes les requêtes et à laquelle les clés d'accès sont liées. */
export function lirePage(env: Env): URL {
  const page = URL.canParse(env.INTERFACE ?? "") ? new URL(env.INTERFACE!) : null;
  if (!page || (page.protocol !== "https:" && !LOCAL.has(page.hostname))) {
    throw new Refus(503, "configuration", "Installation incomplète : l'adresse de l'interface manque. Relancez la mise en ligne.");
  }
  return page;
}

/**
 * Une requête n'est acceptée que si le navigateur déclare qu'elle vient de l'interface. Il écrit
 * lui-même cet en-tête, aucune page ne peut le changer. Quand l'interface et l'API partagent la même
 * adresse, il l'omet en lecture et précise "same-origin".
 */
export function verifierProvenance(requete: Request, page: URL): URL {
  const url = new URL(requete.url);
  if (url.protocol !== "https:" && !LOCAL.has(url.hostname)) {
    throw new Refus(403, "https", "Une connexion sécurisée est nécessaire.");
  }
  const origine = requete.headers.get("origin");
  const chezSoi = origine === null && url.origin === page.origin && requete.headers.get("sec-fetch-site") === "same-origin";
  if (origine !== page.origin && !chezSoi) throw new Refus(403, "provenance", "Requête refusée.");
  if (!["GET", "OPTIONS"].includes(requete.method) && !/^application\/json\b/i.test(requete.headers.get("content-type") ?? "")) {
    throw new Refus(415, "format", "Format de requête non pris en charge.");
  }
  return url;
}

/**
 * Endroit d'où vient une requête, pour compter les essais. Un seul abonné dispose de milliards
 * d'adresses IPv6 : seule la première moitié, la même pour toutes, le désigne.
 */
export function endroit(ip: string): string {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [avant = [], apres = []] = ip.toLowerCase().split("::").map((part) => part.split(":").filter(Boolean));
  const zeros = Array<string>(Math.max(0, 8 - avant.length - apres.length)).fill("0");
  return [...avant, ...zeros, ...apres].slice(0, 4).map((groupe) => groupe.replace(/^0+(?=.)/, "")).join(":");
}

/** Lit le corps sans jamais dépasser la taille permise, quoi que dise l'en-tête. */
export async function lireCorps(requete: Request, maximum: number): Promise<unknown> {
  const trop = (): Refus => new Refus(413, "taille", "Le contenu envoyé est trop volumineux.");
  if (Number(requete.headers.get("content-length") ?? 0) > maximum) throw trop();
  if (!requete.body) return {};
  const lecteur = requete.body.getReader();
  const morceaux: Uint8Array[] = [];
  let taille = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    taille += value.byteLength;
    if (taille > maximum) {
      await lecteur.cancel();
      throw trop();
    }
    morceaux.push(value);
  }
  if (taille === 0) return {};
  const tout = new Uint8Array(taille);
  let position = 0;
  for (const morceau of morceaux) {
    tout.set(morceau, position);
    position += morceau.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(tout));
  } catch {
    throw new Refus(400, "format", "Le contenu envoyé est illisible.");
  }
}
