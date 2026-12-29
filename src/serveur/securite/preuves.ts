// Preuve de possession, selon la norme DPoP (RFC 9449). Le navigateur garde une clé qu'aucun script ne
// peut copier et signe chaque requête avec elle. Un jeton de session volé ne sert donc à rien sans
// cette clé, et comme aucun cookie n'existe, un autre site ne peut rien déclencher à la place du visiteur.

import { Refus } from "../refus.ts";
import { depuisB64, empreinte } from "./jetons.ts";

export type Preuve = {
  /** Empreinte de la clé du navigateur (RFC 7638). */
  cle: string;
  /** Empreinte du jeton présenté avec la preuve, s'il y en a un. */
  jeton: string | null;
};

/** Une preuve sert dans les deux minutes. Une horloge en avance est tolérée jusqu'à trente secondes. */
const AGE_MAX = 120;
const AVANCE_MAX = 30;

const refusee = (): Refus => new Refus(401, "preuve", "Requête refusée. Rechargez la page.");

type Tete = { typ?: unknown; alg?: unknown; jwk?: Record<string, unknown> };
type Contenu = { htm?: unknown; htu?: unknown; iat?: unknown; jti?: unknown; ath?: unknown };

function lire<T extends object>(partie: string): T {
  const lu: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(depuisB64(partie)));
  if (typeof lu !== "object" || lu === null) throw refusee();
  return lu as T;
}
const coordonnee = (valeur: unknown): valeur is string => typeof valeur === "string" && /^[A-Za-z0-9_-]{43}$/.test(valeur);

export async function verifierPreuve(requete: Request, url: URL, maintenant: number): Promise<Preuve> {
  const brut = requete.headers.get("dpop") ?? "";
  const parties = brut.split(".");
  if (brut.length > 1500 || parties.length !== 3 || !parties.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) throw refusee();
  let tete: Tete;
  let contenu: Contenu;
  try {
    tete = lire<Tete>(parties[0]!);
    contenu = lire<Contenu>(parties[1]!);
  } catch {
    throw refusee();
  }
  const { kty, crv, x, y, d } = tete.jwk ?? {};
  if (tete.typ !== "dpop+jwt" || tete.alg !== "ES256" || kty !== "EC" || crv !== "P-256" || !coordonnee(x) || !coordonnee(y) || d !== undefined) throw refusee();
  if (contenu.htm !== requete.method || contenu.htu !== url.origin + url.pathname) throw refusee();
  if (typeof contenu.jti !== "string" || contenu.jti.length < 16 || contenu.jti.length > 64) throw refusee();
  let valide: boolean;
  try {
    const cle = await crypto.subtle.importKey("jwk", { kty, crv, x, y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    valide = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, cle, depuisB64(parties[2]!), new TextEncoder().encode(`${parties[0]}.${parties[1]}`));
  } catch {
    throw refusee();
  }
  if (!valide) throw refusee();
  const age = Math.floor(maintenant / 1000) - (typeof contenu.iat === "number" ? contenu.iat : Number.NaN);
  // L'interface se recale sur l'heure du serveur, jointe à ce refus, et recommence une fois.
  if (!(age <= AGE_MAX && age >= -AVANCE_MAX)) throw new Refus(401, "horloge", "L'horloge de votre appareil est déréglée. Remettez-la à l'heure.");
  return { cle: await empreinte(`{"crv":"P-256","kty":"EC","x":"${x}","y":"${y}"}`), jeton: typeof contenu.ath === "string" ? contenu.ath : null };
}
