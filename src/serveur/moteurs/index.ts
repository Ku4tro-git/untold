import { FICHES, type MoteurId } from "../../commun/moteurs.ts";
import type { Env } from "../env.ts";
import { claude } from "./claude.ts";
import { ErreurMoteur, objet, texteDe, type Demande, type Lecture, type Moteur } from "./commun.ts";
import { gemini } from "./gemini.ts";
import { openai } from "./openai.ts";

export const ADAPTATEURS: Record<MoteurId, Moteur> = { chatgpt: openai, gemini, claude };

export const cleDe = (env: Env, moteur: MoteurId): string | null => env[FICHES[moteur].secret]?.trim() || null;

const DELAI = 150_000;
/** Au-delà, une connexion coupée ou une passerelle en panne arrive après le travail du moteur, donc après facturation. */
const APPEL_LONG = 20_000;
const TAILLE_MAX = 6_000_000;

/** Traduit le refus d'un fournisseur en une cause que l'on sait traiter. */
export function interpreter(statut: number, corps: unknown, attendre: number): ErreurMoteur {
  const erreur = objet(objet(corps).error);
  const message = texteDe(erreur.message);
  const nature = `${texteDe(erreur.code)} ${texteDe(erreur.type)} ${texteDe(erreur.status)}`.toLowerCase();
  const indice = `${nature} ${message.toLowerCase()}`;
  if (/unsupported_country|location is not supported|region.*not supported/.test(indice)) return new ErreurMoteur("region", message);
  if (statut === 402 || /insufficient_quota|credit balance|billing_(hard_limit|not_active|error)/.test(indice)) return new ErreurMoteur("credit_epuise", message);
  if (/web search is not enabled|web search.*(disabled|not enabled)/.test(indice)) return new ErreurMoteur("recherche_coupee", message);
  if (statut === 401 || /api key not valid|invalid_api_key|api_key_invalid|authentication_error/.test(indice)) return new ErreurMoteur("cle_refusee", message);
  if (statut === 403) return new ErreurMoteur(/request not allowed/.test(indice) ? "region" : "cle_refusee", message);
  if (statut === 404 || /model_not_found|model.*(not found|does not exist)/.test(indice)) return new ErreurMoteur("modele", message);
  if (statut === 429) return new ErreurMoteur("debit", message, attendre || Math.ceil(Number(/retry in ([\d.]+)s/.exec(indice)?.[1] ?? 0)));
  if (statut >= 500) return new ErreurMoteur("indisponible", message, attendre);
  return new ErreurMoteur("requete", message);
}

const facturer = (erreur: ErreurMoteur, vrai = true): ErreurMoteur => {
  erreur.facturee ||= vrai;
  return erreur;
};

async function appeler(url: string, entetes: Record<string, string>, corps: unknown): Promise<unknown> {
  const debut = Date.now();
  const long = (): boolean => Date.now() - debut > APPEL_LONG;
  let reponse: Response;
  try {
    reponse = await fetch(url, {
      method: "POST", headers: { ...entetes, "content-type": "application/json" }, body: JSON.stringify(corps),
      // Une redirection emporterait la clé vers un autre hôte : elle n'est jamais suivie.
      redirect: "manual", signal: AbortSignal.timeout(DELAI),
    });
  } catch (cause) {
    const nom = cause instanceof Error ? cause.name : "";
    throw facturer(new ErreurMoteur(nom === "TimeoutError" || nom === "AbortError" ? "delai" : "indisponible"), long());
  }
  if (reponse.status >= 300 && reponse.status < 400) throw new ErreurMoteur("indisponible", "Redirection refusée");
  if (Number(reponse.headers.get("content-length") ?? 0) > TAILLE_MAX) throw facturer(new ErreurMoteur("requete", "Réponse trop volumineuse"));
  let json: unknown = null;
  try {
    json = await reponse.json();
  } catch {
    if (reponse.ok) throw facturer(new ErreurMoteur("indisponible", "Réponse illisible"));
  }
  if (!reponse.ok) {
    const attendre = Number(reponse.headers.get("retry-after") ?? 0);
    throw facturer(interpreter(reponse.status, json, Number.isFinite(attendre) ? Math.min(attendre, 3600) : 0), reponse.status >= 500 && long());
  }
  return json;
}

/** Pose une question à un moteur et rend une lecture normalisée. */
export async function interroger(moteur: MoteurId, demande: Demande): Promise<Lecture> {
  const adaptateur = ADAPTATEURS[moteur];
  const { url, entetes, corps } = adaptateur.preparer(demande);
  const json = await appeler(url, entetes, corps);
  try {
    return adaptateur.lire(json, demande);
  } catch (erreur) {
    if (!(erreur instanceof ErreurMoteur)) throw erreur;
    // Une réponse vide ou un refus de répondre consomment des jetons. Une panne déclarée, seulement s'ils sont comptés.
    erreur.usage = adaptateur.usage(json);
    throw facturer(erreur, erreur.code !== "indisponible" || erreur.usage.jetonsEntree + erreur.usage.jetonsSortie > 0);
  }
}

/** Vérifie une clé par un appel gratuit. */
export async function verifierCle(moteur: MoteurId, cle: string): Promise<{ valide: boolean; code: string | null }> {
  const { url, entetes } = ADAPTATEURS[moteur].verifier(cle);
  try {
    const reponse = await fetch(url, { headers: entetes, redirect: "manual", signal: AbortSignal.timeout(15_000) });
    if (reponse.ok) return { valide: true, code: null };
    return { valide: false, code: interpreter(reponse.status, await reponse.json().catch(() => null), 0).code };
  } catch {
    return { valide: false, code: "indisponible" };
  }
}
