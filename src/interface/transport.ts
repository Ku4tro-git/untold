import { autoriser, recaler } from "./session.ts";

export type Methode = "GET" | "POST" | "PATCH" | "DELETE";

/** Ces adresses n'ouvrent ni n'utilisent de session. Le lecteur d'un rapport ne laisse donc rien dans son navigateur. */
const SANS_SESSION = new Set(["/api/rapport", "/api/invitation", "/api/connexion/sel", "/api/mot-de-passe/fuites"]);

/** Seul endroit qui parle au serveur. La démonstration le remplace par des données fictives. */
export async function transporter(methode: Methode, chemin: string, corps?: unknown, recale = false): Promise<{ statut: number; donnees: unknown }> {
  const adresse = __API__ + chemin;
  const reponse = await fetch(adresse, {
    method: methode, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
    headers: { ...(!SANS_SESSION.has(chemin) && (await autoriser(methode, adresse))), ...(methode !== "GET" && { "content-type": "application/json" }) },
    ...(methode !== "GET" && { body: JSON.stringify(corps ?? {}) }),
  });
  const donnees: unknown = await reponse.json().catch(() => null);
  const { code, maintenant } = (donnees ?? {}) as { code?: string; maintenant?: number };
  if (code === "horloge" && maintenant && !recale) {
    recaler(maintenant);
    return transporter(methode, chemin, corps, true);
  }
  return { statut: reponse.status, donnees };
}
