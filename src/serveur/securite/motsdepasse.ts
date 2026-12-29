// Mot de passe. Le navigateur le transforme par un long calcul et n'envoie que le résultat : ni le
// serveur ni GitHub ne le reçoivent. La base garde une empreinte de ce résultat, faite avec un secret
// qu'elle ne contient pas. Recopier la base ne permet donc pas d'essayer des mots de passe.

import type { Env } from "../env.ts";
import { Refus } from "../refus.ts";
import type { Contexte } from "../routeur.ts";
import { jeton } from "../valider.ts";
import { depuisB64, memeSecret, signer, versB64 } from "./jetons.ts";

const MINUTE = 60_000;

/** Champs envoyés quand on choisit un mot de passe : le sel tiré au hasard et le résultat du calcul. */
export const CHOIX = { sel: { nom: "Sel", lire: jeton(22, 22) }, preuve: { nom: "Mot de passe", lire: jeton(43, 43) } } as const;

export const empreinteMotDePasse = (env: Env, preuve: string): Promise<string> => signer(env.SECRET_APPLICATION!, "motdepasse", preuve);

/** Sel d'un compte. Une adresse inconnue reçoit un faux sel, toujours le même : rien ne dit qu'elle n'a pas de compte. */
export async function selDe(env: Env, email: string): Promise<string> {
  const [ligne, faux] = await Promise.all([
    env.DB.prepare("SELECT sel FROM utilisateurs WHERE email = ?1 AND verif IS NOT NULL AND desactive_le IS NULL").bind(email).first<{ sel: string }>(),
    signer(env.SECRET_APPLICATION!, "sel", email),
  ]);
  // Seize octets, comme un vrai : la forme d'un faux sel ne doit pas le trahir.
  return ligne?.sel ?? versB64(depuisB64(faux).slice(0, 16));
}

/** Cinq essais par quart d'heure depuis un même endroit, cent par heure en tout pour un même compte. */
const BORNES = [{ max: 5, duree: 15 * MINUTE }, { max: 100, duree: 60 * MINUTE }] as const;

/**
 * Vérifie un mot de passe. L'essai est compté avant la vérification : cent requêtes simultanées ne
 * donnent pas cent essais. Renvoie ce qu'il faut écrire une fois la personne reconnue.
 */
export async function verifierMotDePasse(
  { env, db, adresse, maintenant, journal }: Pick<Contexte, "env" | "db" | "adresse" | "maintenant" | "journal">, email: string, preuve: string,
  message = "Adresse ou mot de passe incorrect.",
): Promise<{ id: string; nom: string; oublier: D1PreparedStatement[] }> {
  const secret = env.SECRET_APPLICATION!;
  const compte = await db.prepare("SELECT id, nom, verif FROM utilisateurs WHERE email = ?1 AND verif IS NOT NULL AND desactive_le IS NULL")
    .bind(email).first<{ id: string; nom: string; verif: string }>();
  const cles = await Promise.all([signer(secret, "adresse", `${email}\n${adresse}`), signer(secret, "adresse", email)]);
  const essais = (await db.batch<{ nombre: number; fin: number }>(cles.map((cle, i) => db.prepare(
    `INSERT INTO essais (cle, nombre, fin) VALUES (?1, 1, ?2)
     ON CONFLICT (cle) DO UPDATE SET nombre = CASE WHEN fin <= ?3 THEN 1 ELSE nombre + 1 END, fin = CASE WHEN fin <= ?3 THEN ?2 ELSE fin END
     RETURNING nombre, fin`,
  ).bind(cle, maintenant + BORNES[i]!.duree, maintenant)))).map((lot) => lot.results[0]!);
  const borne = essais.findIndex(({ nombre }, i) => nombre > BORNES[i]!.max);
  if (borne >= 0) {
    // Une seule ligne de journal par blocage, et aucune pour une adresse inconnue.
    if (compte && essais[borne]!.nombre === BORNES[borne]!.max + 1) await (await journal("connexion_bloquee", compte.nom, "Visiteur")).run();
    const minutes = Math.max(1, Math.ceil((essais[borne]!.fin - maintenant) / MINUTE));
    throw new Refus(429, "essais", `Trop d'essais. Réessayez dans ${minutes} minute${minutes > 1 ? "s" : ""}.`);
  }
  // Le même travail est fait que le compte existe ou non : la durée de la réponse n'apprend rien.
  const bon = await memeSecret(await empreinteMotDePasse(env, preuve), compte?.verif ?? "aucun");
  if (!compte || !bon) throw new Refus(403, "identifiants", message);
  return {
    id: compte.id, nom: compte.nom,
    oublier: [
      db.prepare("DELETE FROM essais WHERE cle = ?1").bind(cles[0]!),
      db.prepare("UPDATE essais SET nombre = nombre - 1 WHERE cle = ?1").bind(cles[1]!),
    ],
  };
}

/**
 * Mots de passe déjà vus dans des fuites, d'après Have I Been Pwned. On ne lui donne que cinq caractères
 * d'une empreinte, il renvoie des centaines de suites possibles, et le navigateur cherche la sienne.
 * S'il ne répond pas, seule la longueur est exigée.
 */
export async function fuitesConnues(debut: string): Promise<string> {
  try {
    const reponse = await fetch(`https://api.pwnedpasswords.com/range/${debut}`, {
      headers: { "add-padding": "true", "user-agent": "Untold" }, redirect: "manual", signal: AbortSignal.timeout(4000),
    });
    return reponse.status === 200 ? (await reponse.text()).slice(0, 200_000) : "";
  } catch {
    return "";
  }
}
