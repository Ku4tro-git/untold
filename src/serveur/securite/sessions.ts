import type { Env } from "../env.ts";
import { empreinte, identifiant, jetonAleatoire } from "./jetons.ts";
import type { Preuve } from "./preuves.ts";

export type Role = "admin" | "membre" | "client";

export type Session = {
  id: string;
  empreinte: string;
  utilisateurId: string;
  nom: string;
  email: string | null;
  role: Role;
  clientId: string | null;
  /** Projet d'un compte client : il ouvre tous ses sites, et aucun autre. */
  projetId: string | null;
  restreinte: boolean;
  confirmeeLe: number;
};

const MINUTE = 60_000;
export const DUREE_SESSION = 24 * 60 * MINUTE;
export const INACTIVITE = 8 * 60 * MINUTE;
export const DUREE_RESTREINTE = 15 * MINUTE;
/** Une action sensible demande une identité confirmée depuis moins de dix minutes. */
export const DUREE_CONFIRMATION = 10 * MINUTE;

/** "iPhone, Safari" suffit pour reconnaître ses propres sessions, sans garder la signature complète. */
export function appareilDe(requete: Request): string {
  const agent = requete.headers.get("user-agent") ?? "";
  const systeme = /iPhone/.test(agent) ? "iPhone" : /iPad/.test(agent) ? "iPad" : /Android/.test(agent) ? "Android"
    : /Mac OS X/.test(agent) ? "Mac" : /Windows/.test(agent) ? "Windows" : /Linux/.test(agent) ? "Linux" : "Appareil inconnu";
  const navigateur = /Edg\//.test(agent) ? "Edge" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\/|CriOS\//.test(agent) ? "Chrome"
    : /Safari\//.test(agent) ? "Safari" : "";
  return navigateur ? `${systeme}, ${navigateur}` : systeme;
}

export async function ouvrirSession(
  env: Env, requete: Request, utilisateurId: string, restreinte: boolean, cle: string, maintenant: number,
): Promise<{ jeton: string; requete: D1PreparedStatement }> {
  const jeton = jetonAleatoire();
  const duree = restreinte ? DUREE_RESTREINTE : DUREE_SESSION;
  return {
    jeton,
    requete: env.DB.prepare(
      `INSERT INTO sessions (empreinte, id, utilisateur_id, appareil, restreinte, confirmee_le, vue_le, expire_le, cree_le, cle)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?6, ?8)`,
    ).bind(await empreinte(jeton), identifiant(), utilisateurId, appareilDe(requete), restreinte ? 1 : 0, maintenant, maintenant + duree, cle),
  };
}

type LigneSession = {
  id: string; empreinte: string; utilisateur_id: string; restreinte: number; confirmee_le: number; vue_le: number;
  nom: string; email: string | null; role: Role; client_id: string | null; projet_id: string | null;
};

/** Le jeton ne suffit pas : il faut aussi la preuve signée par la clé du navigateur qui a ouvert la session. */
export async function lireSession(env: Env, requete: Request, preuve: Preuve, maintenant: number): Promise<Session | null> {
  const jeton = /^DPoP ([A-Za-z0-9_-]{43})$/.exec(requete.headers.get("authorization") ?? "")?.[1];
  if (!jeton) return null;
  const recue = await empreinte(jeton);
  if (preuve.jeton !== recue) return null;
  const ligne = await env.DB.prepare(
    `SELECT s.id, s.empreinte, s.utilisateur_id, s.restreinte, s.confirmee_le, s.vue_le, u.nom, u.email, u.role, u.client_id, c.projet_id
     FROM sessions s JOIN utilisateurs u ON u.id = s.utilisateur_id LEFT JOIN clients c ON c.id = u.client_id
     WHERE s.empreinte = ?1 AND s.cle = ?4 AND s.expire_le > ?2 AND s.vue_le > ?3 AND u.desactive_le IS NULL`,
  ).bind(recue, maintenant, maintenant - INACTIVITE, preuve.cle).first<LigneSession>();
  if (!ligne) return null;
  // L'activité est notée toutes les cinq minutes au plus, pour économiser les écritures.
  if (maintenant - ligne.vue_le > 5 * MINUTE) {
    // Un quota d'écriture épuisé ne doit pas empêcher de lire.
    await env.DB.prepare("UPDATE sessions SET vue_le = ?1 WHERE empreinte = ?2").bind(maintenant, ligne.empreinte).run().catch(() => undefined);
  }
  return {
    id: ligne.id, empreinte: ligne.empreinte, utilisateurId: ligne.utilisateur_id, nom: ligne.nom, email: ligne.email, role: ligne.role,
    clientId: ligne.client_id, projetId: ligne.projet_id, restreinte: ligne.restreinte === 1, confirmeeLe: ligne.confirmee_le,
  };
}
