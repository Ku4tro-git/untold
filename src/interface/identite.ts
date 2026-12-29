// Tout ce qui prouve qui l'on est : mot de passe, clé d'accès, code de secours.

import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { LONGUEUR_MIN, TOURS } from "../commun/mot-de-passe.ts";
import type { Role } from "../commun/types.ts";
import { envoyer, ErreurApi } from "./api.ts";
import { aleatoire, enB64, octets, oublier, retenir } from "./session.ts";

export { aUneSession, oublier, oublierRefusee } from "./session.ts";

/** Un serveur qui ouvre une session joint son jeton à la réponse : on le garde, et on rend le reste. */
async function ouvrirAvec<T>(chemin: string, corps: unknown): Promise<T> {
  const { session, ...reste } = await envoyer<{ session: string }>("POST", chemin, corps);
  await retenir(session);
  return reste as T;
}

// Mot de passe

/**
 * Le mot de passe ne quitte jamais l'appareil. Six cent mille tours de calcul le changent en une suite
 * qui sert de preuve : l'essai d'un mot de passe au hasard coûte ce même calcul à un voleur.
 */
async function calculer(motDePasse: string, sel: string): Promise<string> {
  const base = await crypto.subtle.importKey("raw", octets(motDePasse.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  return enB64(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: octets(sel), iterations: TOURS }, base, 256));
}

/** Cherche le mot de passe parmi ceux des fuites connues, en ne montrant que cinq caractères de son empreinte. */
async function dejaFuite(motDePasse: string): Promise<boolean> {
  const empreinte = [...new Uint8Array(await crypto.subtle.digest("SHA-1", octets(motDePasse.normalize("NFKC"))))].map((n) => n.toString(16).padStart(2, "0")).join("").toUpperCase();
  const { suites } = await envoyer<{ suites: string }>("POST", "/api/mot-de-passe/fuites", { debut: empreinte.slice(0, 5) }).catch(() => ({ suites: "" }));
  return suites.split("\n").some((ligne) => {
    const [suite, fois] = ligne.trim().split(":");
    return suite === empreinte.slice(5) && Number(fois) > 0;
  });
}

async function choisir(motDePasse: string): Promise<{ sel: string; preuve: string }> {
  if ([...motDePasse].length < LONGUEUR_MIN) throw new ErreurApi(0, "court", `Mot de passe trop court : ${LONGUEUR_MIN} caractères au moins.`);
  if (await dejaFuite(motDePasse)) throw new ErreurApi(0, "fuite", "Ce mot de passe figure dans une fuite de données connue. Choisissez-en un autre.");
  const sel = aleatoire(16);
  return { sel, preuve: await calculer(motDePasse, sel) };
}

async function prouver(email: string, motDePasse: string): Promise<string> {
  const { sel } = await envoyer<{ sel: string }>("POST", "/api/connexion/sel", { email });
  return calculer(motDePasse, sel);
}

export const connecter = async (email: string, motDePasse: string): Promise<void> =>
  void (await ouvrirAvec("/api/connexion/mot-de-passe", { email, preuve: await prouver(email, motDePasse) }));

export const confirmer = async (email: string, motDePasse: string): Promise<void> =>
  void (await envoyer("POST", "/api/confirmation/mot-de-passe", { preuve: await prouver(email, motDePasse) }));

/** Après un code de secours, le serveur ouvre une session complète. Sinon, celle en cours continue. */
export async function changerMotDePasse(motDePasse: string): Promise<void> {
  const { session } = await envoyer<{ session?: string }>("POST", "/api/compte/mot-de-passe", await choisir(motDePasse));
  if (session) await retenir(session);
}

// Création de compte

export const installer = async (v: { code: string; nom: string; email: string; motDePasse: string }): Promise<string[]> =>
  (await ouvrirAvec<{ codes: string[] }>("/api/installation", { code: v.code, nom: v.nom, email: v.email, ...(await choisir(v.motDePasse)) })).codes;

/** `motDePasse` : le lien rend l'accès à un compte existant, dont l'adresse est donnée. */
export type Invitation = { nom: string; role: Role; client: string | null; email: string | null; motDePasse: boolean };
export const lireInvitation = (jeton: string): Promise<Invitation> => envoyer<Invitation>("POST", "/api/invitation", { jeton });

/** Renvoie les codes de secours du compte, neufs dans tous les cas. */
export const accepter = async (jeton: string, email: string | null, motDePasse: string): Promise<string[]> =>
  (await ouvrirAvec<{ codes: string[] }>("/api/invitation/accepter", { jeton, email, ...(await choisir(motDePasse)) })).codes;

export const utiliserCode = async (code: string): Promise<void> => void (await ouvrirAvec("/api/connexion/secours", { code }));

// Clés d'accès

export const clesDisponibles = (): boolean => browserSupportsWebAuthn();

const appareilCourant = (): string => {
  const agent = navigator.userAgent;
  return /iPhone/.test(agent) ? "iPhone" : /iPad/.test(agent) ? "iPad" : /Android/.test(agent) ? "Android"
    : /Mac OS X/.test(agent) ? "Mac" : /Windows/.test(agent) ? "Windows" : /Linux/.test(agent) ? "Linux" : "Mon appareil";
};

function traduire(erreur: unknown): never {
  if (erreur instanceof ErreurApi) throw erreur;
  const nom = erreur instanceof Error ? erreur.name : "";
  if (nom === "InvalidStateError") throw new ErreurApi(0, "deja", "Cet appareil a déjà une clé d'accès pour ce compte.");
  if (nom === "NotAllowedError" || nom === "AbortError") throw new ErreurApi(0, "annule", "Demande annulée ou expirée. Recommencez quand vous êtes prêt.");
  throw new ErreurApi(0, "cle", "Votre navigateur n'a pas pu utiliser de clé d'accès. Essayez avec un navigateur à jour.");
}

type Demande<T> = { options: T; defi: string };
const signer = async (chemin: string): Promise<{ defi: string; reponse: unknown }> => {
  const { options, defi } = await envoyer<Demande<PublicKeyCredentialRequestOptionsJSON>>("POST", chemin);
  return { defi, reponse: await startAuthentication({ optionsJSON: options }).catch(traduire) };
};

export const connecterParCle = async (): Promise<void> => void (await ouvrirAvec("/api/connexion/verifier", await signer("/api/connexion/options")));
export const confirmerParCle = async (): Promise<void> => void (await envoyer("POST", "/api/confirmation/verifier", await signer("/api/confirmation/options")));

export async function ajouterCle(): Promise<void> {
  const { options, defi } = await envoyer<Demande<PublicKeyCredentialCreationOptionsJSON>>("POST", "/api/compte/cles/options");
  const reponse = await startRegistration({ optionsJSON: options }).catch(traduire);
  const { session } = await envoyer<{ session?: string }>("POST", "/api/compte/cles/verifier", { appareil: appareilCourant(), defi, reponse });
  if (session) await retenir(session);
}

export async function deconnecter(): Promise<void> {
  await envoyer("POST", "/api/deconnexion").catch(() => undefined);
  await oublier();
}
