// Aléa, empreintes et signatures. Tout passe par WebCrypto, rien n'est réinventé.

const encodeur = new TextEncoder();

export const versB64 = (octets: Uint8Array): string => {
  let binaire = "";
  for (const octet of octets) binaire += String.fromCharCode(octet);
  return btoa(binaire).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export const depuisB64 = (texte: string): Uint8Array<ArrayBuffer> => {
  const binaire = atob(texte.replace(/-/g, "+").replace(/_/g, "/"));
  const octets = new Uint8Array(binaire.length);
  for (let i = 0; i < binaire.length; i++) octets[i] = binaire.charCodeAt(i);
  return octets;
};

/** Jeton imprévisible : 32 octets par défaut, soit 256 bits. */
export const jetonAleatoire = (octets = 32): string => versB64(crypto.getRandomValues(new Uint8Array(octets)));

export const identifiant = (): string => jetonAleatoire(16);

/** Empreinte d'un jeton à forte entropie : la base ne contient jamais le jeton lui-même. */
export const empreinte = async (texte: string): Promise<string> =>
  versB64(new Uint8Array(await crypto.subtle.digest("SHA-256", encodeur.encode(texte))));

export type Usage = "defi" | "secours" | "adresse" | "motdepasse" | "sel" | "google";

/** Clé propre à chaque usage, dérivée de la clé maîtresse par HKDF. */
async function cleDeriveePour(secret: string, usage: Usage): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", encodeur.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: encodeur.encode("untold"), info: encodeur.encode(usage) },
    base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign", "verify"],
  );
}

const cles = new Map<string, Promise<CryptoKey>>();
function clePour(secret: string, usage: Usage): Promise<CryptoKey> {
  const nom = `${usage}\n${secret}`;
  let cle = cles.get(nom);
  if (!cle) cles.set(nom, (cle = cleDeriveePour(secret, usage)));
  return cle;
}

export async function signer(secret: string, usage: Usage, message: string): Promise<string> {
  return versB64(new Uint8Array(await crypto.subtle.sign("HMAC", await clePour(secret, usage), encodeur.encode(message))));
}

/** `crypto.subtle.verify` compare en temps constant. */
export async function verifierSignature(secret: string, usage: Usage, message: string, signature: string): Promise<boolean> {
  try {
    return await crypto.subtle.verify("HMAC", await clePour(secret, usage), depuisB64(signature), encodeur.encode(message));
  } catch {
    return false;
  }
}

/** Compare deux secrets sans révéler, par le temps de réponse, où ils diffèrent. */
export async function memeSecret(recu: string, attendu: string): Promise<boolean> {
  const [a, b] = await Promise.all([recu, attendu].map((t) => crypto.subtle.digest("SHA-256", encodeur.encode(t))));
  return crypto.subtle.timingSafeEqual(a!, b!);
}

/** Clé de chiffrement des jetons confiés par un autre service. Distincte de toutes les clés de signature. */
async function cleDeChiffrement(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", encodeur.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: encodeur.encode("untold"), info: encodeur.encode("chiffrement") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

/** Chiffre et authentifie : une valeur modifiée dans la base ne se déchiffre pas. */
export async function chiffrer(secret: string, texte: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const chiffre = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await cleDeChiffrement(secret), encodeur.encode(texte));
  return `${versB64(iv)}.${versB64(new Uint8Array(chiffre))}`;
}

/** Nul quand la clé maîtresse a changé, ou que la valeur a été touchée. */
export async function dechiffrer(secret: string, valeur: string): Promise<string | null> {
  const [iv = "", chiffre = ""] = valeur.split(".");
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: depuisB64(iv) }, await cleDeChiffrement(secret), depuisB64(chiffre)));
  } catch {
    return null;
  }
}
