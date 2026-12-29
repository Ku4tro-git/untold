// La session de ce navigateur tient en deux choses : un jeton, et une clé qu'aucun script ne peut
// recopier, pas même ceux de cette page. Chaque requête est signée avec cette clé, selon la norme DPoP
// (RFC 9449). Le tout reste dans IndexedDB, le seul stockage qui accepte une clé non exportable.

type Gardee = { cles: CryptoKeyPair; jeton: string | null };

const encodeur = new TextEncoder();
export const octets = (texte: string): Uint8Array<ArrayBuffer> => encodeur.encode(texte);
export const enB64 = (o: ArrayBuffer | Uint8Array): string =>
  btoa(Array.from(new Uint8Array(o), (n) => String.fromCharCode(n)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const aleatoire = (taille: number): string => enB64(crypto.getRandomValues(new Uint8Array(taille)));

/** Sans stockage, en navigation privée par exemple, la session dure le temps de la page. */
let enMemoire: Gardee | null = null;

function ranger<T>(agir: (rayon: IDBObjectStore, rendre: (valeur: T) => void) => void): Promise<T> {
  return new Promise((reussir, echouer) => {
    const ouverture = indexedDB.open("untold", 1);
    ouverture.onupgradeneeded = () => ouverture.result.createObjectStore("session");
    ouverture.onerror = () => echouer(ouverture.error);
    ouverture.onsuccess = () => {
      const base = ouverture.result;
      const transaction = base.transaction("session", "readwrite");
      let valeur: T;
      agir(transaction.objectStore("session"), (v) => { valeur = v; });
      transaction.oncomplete = () => { base.close(); reussir(valeur); };
      transaction.onerror = transaction.onabort = () => { base.close(); echouer(transaction.error); };
    };
  });
}

const lire = async (): Promise<Gardee | null> => enMemoire ?? ranger<Gardee | null>((rayon, rendre) => {
  const demande = rayon.get("actuelle");
  demande.onsuccess = () => rendre((demande.result as Gardee | undefined) ?? null);
}).catch(() => null);

/** Garde la session, ou celle qu'un autre onglet vient de poser quand `siAbsente` est demandé. */
const garder = (session: Gardee, siAbsente = false): Promise<Gardee> => ranger<Gardee>((rayon, rendre) => {
  const demande = rayon.get("actuelle");
  demande.onsuccess = () => {
    if (siAbsente && demande.result) return rendre(demande.result as Gardee);
    rayon.put(session, "actuelle");
    rendre(session);
  };
}).catch(() => (enMemoire = session));

/** Deux requêtes parties ensemble doivent partager la même clé. */
let creation: Promise<Gardee> | null = null;
async function ouvrir(): Promise<Gardee> {
  const gardee = await lire();
  if (gardee) return gardee;
  creation ??= crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"])
    .then((cles) => garder({ cles, jeton: null }, true)).finally(() => { creation = null; });
  return creation;
}

export const aUneSession = async (): Promise<boolean> => Boolean((await lire())?.jeton);
export async function retenir(jeton: string): Promise<void> { await garder({ ...(await ouvrir()), jeton }); }
/** Oublie le jeton et la clé : la prochaine connexion en crée une neuve. */
export async function oublier(): Promise<void> {
  enMemoire = null;
  await ranger<void>((rayon) => { rayon.delete("actuelle"); }).catch(() => undefined);
}

/** Jeton de la dernière requête partie de cette page. */
let envoye: string | null = null;
/** Oublie la session que le serveur vient de refuser, sauf si un autre onglet en a ouvert une nouvelle entre-temps. */
export async function oublierRefusee(): Promise<void> {
  if ((await lire())?.jeton === envoye) await oublier();
}

/** Écart entre l'horloge de l'appareil et celle du serveur, corrigé au premier refus. */
let decalage = 0;
export const recaler = (heureDuServeur: number): void => { decalage = heureDuServeur - Date.now(); };

/** En-têtes d'une requête : la preuve signée et, une fois connecté, le jeton. */
export async function autoriser(methode: string, adresse: string): Promise<Record<string, string>> {
  const { cles, jeton } = await ouvrir();
  envoye = jeton;
  const { x, y } = await crypto.subtle.exportKey("jwk", cles.publicKey);
  const partie = (valeur: unknown): string => enB64(octets(JSON.stringify(valeur)));
  const texte = `${partie({ typ: "dpop+jwt", alg: "ES256", jwk: { kty: "EC", crv: "P-256", x, y } })}.${partie({
    jti: aleatoire(16), htm: methode, htu: adresse.split("?")[0], iat: Math.floor((Date.now() + decalage) / 1000),
    ...(jeton && { ath: enB64(await crypto.subtle.digest("SHA-256", octets(jeton))) }),
  })}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, cles.privateKey, octets(texte));
  return { dpop: `${texte}.${enB64(signature)}`, ...(jeton && { authorization: `DPoP ${jeton}` }) };
}
