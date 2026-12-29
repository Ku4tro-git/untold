// Connexion par clé d'accès (WebAuthn), en option à côté du mot de passe. Elle est liée au domaine de
// l'interface et ne peut être ni devinée ni donnée à une fausse page. La vérification des signatures est
// confiée à SimpleWebAuthn, une bibliothèque relue publiquement.

import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { Env } from "../env.ts";
import { Refus } from "../refus.ts";
import { depuisB64, empreinte, jetonAleatoire, signer, verifierSignature, versB64 } from "./jetons.ts";

export type TypeDefi = "ajout" | "connexion" | "confirmation";

/** `k` : clé du navigateur qui l'a demandé. */
type Defi = { t: TypeDefi; s: string; d: string; k: string; e: number };

const VALIDITE = 5 * 60_000;
/** ES256 et RS256 couvrent les téléphones, ordinateurs et clés physiques en circulation. */
const ALGORITHMES = [-8, -7, -257];

const encodeur = new TextEncoder();
const refusCle = (): Refus => new Refus(400, "cle_acces", "Clé d'accès non reconnue. Recommencez.");

/** Ce que chaque étape sait de la demande : la page d'où elle vient, la clé du navigateur et l'heure. */
type Cadre = { env: Env; page: URL; cle: string; maintenant: number };

/**
 * Le défi n'est pas écrit en base : il part signé vers le navigateur, qui le renvoie. Il est lié à son
 * usage, à son sujet et au navigateur qui l'a demandé. Un visiteur anonyme ne peut donc ni remplir la
 * base en demandant des défis en boucle, ni se servir de celui d'un autre.
 */
async function emettre({ env, cle, maintenant }: Cadre, type: TypeDefi, sujet: string): Promise<{ clair: string; signe: string }> {
  const defi: Defi = { t: type, s: sujet, d: jetonAleatoire(), k: cle, e: maintenant + VALIDITE };
  const charge = versB64(encodeur.encode(JSON.stringify(defi)));
  return { clair: defi.d, signe: `${charge}.${await signer(env.SECRET_APPLICATION!, "defi", charge)}` };
}

async function reprendre({ env, cle, maintenant }: Cadre, type: TypeDefi, sujet: string, signe: string): Promise<Defi> {
  const [charge, signature] = signe.split(".");
  if (!charge || !signature || !(await verifierSignature(env.SECRET_APPLICATION!, "defi", charge, signature))) throw refusCle();
  const defi = JSON.parse(new TextDecoder().decode(depuisB64(charge))) as Defi;
  if (defi.t !== type || defi.s !== sujet || defi.k !== cle || defi.e < maintenant) throw refusCle();
  return defi;
}

/** Marque le défi comme servi. L'insertion échoue s'il l'a déjà été. */
async function consommer(env: Env, defi: Defi): Promise<void> {
  const { meta } = await env.DB.prepare("INSERT OR IGNORE INTO defis_utilises (empreinte, expire_le) VALUES (?1, ?2)")
    .bind(await empreinte(defi.d), defi.e).run();
  if (meta.changes !== 1) throw refusCle();
}

export type NouvelleCle = { id: string; clePublique: string; compteur: number; transports: string; synchronisee: boolean };

export async function proposerInscription(c: Cadre, utilisateur: { id: string; nom: string; email: string | null }, exclure: string[]) {
  const { clair, signe } = await emettre(c, "ajout", utilisateur.id);
  const options = await generateRegistrationOptions({
    rpName: "Untold", rpID: c.page.hostname, userName: utilisateur.email ?? utilisateur.nom, userDisplayName: utilisateur.nom,
    userID: encodeur.encode(utilisateur.id), challenge: depuisB64(clair), timeout: VALIDITE, attestationType: "none",
    excludeCredentials: exclure.map((id) => ({ id })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    supportedAlgorithmIDs: ALGORITHMES,
  });
  return { options, defi: signe };
}

export async function verifierInscription(c: Cadre, utilisateurId: string, signe: string, reponse: Record<string, unknown>): Promise<NouvelleCle> {
  const defi = await reprendre(c, "ajout", utilisateurId, signe);
  let verdict: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
  try {
    verdict = await verifyRegistrationResponse({
      response: reponse as unknown as RegistrationResponseJSON, expectedChallenge: defi.d, expectedOrigin: c.page.origin,
      expectedRPID: c.page.hostname, requireUserPresence: true, requireUserVerification: true, supportedAlgorithmIDs: ALGORITHMES,
    });
  } catch {
    throw refusCle();
  }
  if (!verdict.verified) throw refusCle();
  await consommer(c.env, defi);
  const { credential, credentialBackedUp } = verdict.registrationInfo;
  return {
    id: credential.id, clePublique: versB64(credential.publicKey), compteur: credential.counter,
    transports: JSON.stringify((credential.transports ?? []).slice(0, 8)), synchronisee: credentialBackedUp,
  };
}

export async function proposerConnexion(c: Cadre, type: "connexion" | "confirmation", sujet: string, permises: string[]) {
  const { clair, signe } = await emettre(c, type, sujet);
  const options = await generateAuthenticationOptions({
    rpID: c.page.hostname, challenge: depuisB64(clair), timeout: VALIDITE, userVerification: "required",
    // Vide à la connexion : le navigateur propose les clés qu'il connaît, sans que l'on révèle qui a un compte.
    allowCredentials: permises.map((id) => ({ id })),
  });
  return { options, defi: signe };
}

type LigneCle = { id: string; cle_publique: string; compteur: number; utilisateur_id: string; nom: string };

export async function verifierConnexion(
  c: Cadre, type: "connexion" | "confirmation", sujet: string, signe: string, reponse: Record<string, unknown>,
): Promise<{ utilisateurId: string; nom: string; majCle: D1PreparedStatement }> {
  const defi = await reprendre(c, type, sujet, signe);
  const id = reponse.id;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{16,1400}$/.test(id)) throw refusCle();
  const cle = await c.env.DB.prepare(
    `SELECT c.id, c.cle_publique, c.compteur, c.utilisateur_id, u.nom
     FROM cles_acces c JOIN utilisateurs u ON u.id = c.utilisateur_id
     WHERE c.id = ?1 AND u.desactive_le IS NULL AND (?2 = '' OR c.utilisateur_id = ?2)`,
  ).bind(id, type === "confirmation" ? sujet : "").first<LigneCle>();
  if (!cle) throw refusCle();
  let verdict: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
  try {
    verdict = await verifyAuthenticationResponse({
      response: reponse as unknown as AuthenticationResponseJSON, expectedChallenge: defi.d, expectedOrigin: c.page.origin,
      expectedRPID: c.page.hostname, requireUserVerification: true,
      credential: { id: cle.id, publicKey: depuisB64(cle.cle_publique), counter: cle.compteur },
    });
  } catch {
    throw refusCle();
  }
  if (!verdict.verified) throw refusCle();
  await consommer(c.env, defi);
  return {
    utilisateurId: cle.utilisateur_id, nom: cle.nom,
    majCle: c.env.DB.prepare("UPDATE cles_acces SET compteur = ?1, utilisee_le = ?2, synchronisee = ?3 WHERE id = ?4")
      .bind(verdict.authenticationInfo.newCounter, c.maintenant, verdict.authenticationInfo.credentialBackedUp ? 1 : 0, cle.id),
  };
}

// Codes de secours : seize caractères sans ambiguïté de lecture, soit 80 bits.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function nouveauxCodes(): string[] {
  return Array.from({ length: 8 }, () => {
    const octets = crypto.getRandomValues(new Uint8Array(16));
    const lettres = [...octets].map((octet) => ALPHABET[octet % 32]!).join("");
    return lettres.match(/.{4}/g)!.join("-");
  });
}

export const empreinteCode = (env: Env, code: string): Promise<string> =>
  signer(env.SECRET_APPLICATION!, "secours", code.toUpperCase().replace(/[^A-Z0-9]/g, ""));

export async function enregistrerCodes(env: Env, utilisateurId: string, codes: string[]): Promise<D1PreparedStatement[]> {
  const empreintes = await Promise.all(codes.map((code) => empreinteCode(env, code)));
  return [
    env.DB.prepare("DELETE FROM codes_secours WHERE utilisateur_id = ?1").bind(utilisateurId),
    env.DB.prepare("INSERT INTO codes_secours (empreinte, utilisateur_id) SELECT value, ?1 FROM json_each(?2)").bind(utilisateurId, JSON.stringify(empreintes)),
  ];
}

export function ajouterCle(env: Env, cle: NouvelleCle, utilisateurId: string, nom: string, maintenant: number): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO cles_acces (id, utilisateur_id, cle_publique, compteur, transports, nom, synchronisee, cree_le, utilisee_le)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)`,
  ).bind(cle.id, utilisateurId, cle.clePublique, cle.compteur, cle.transports, nom, cle.synchronisee ? 1 : 0, maintenant);
}
