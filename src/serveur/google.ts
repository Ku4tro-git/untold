// Search Console et Google Analytics, en lecture seule. Le navigateur ne voit jamais un jeton : il porte seulement le code à usage
// unique que Google rend après l'accord, inutilisable sans le secret de l'application ni le vérificateur PKCE.

import { assistantDe, DEBUT_IA_GOOGLE, joursDe, SOURCES_IA, type Fenetre } from "../commun/performance.ts";
import type { AssistantId, LectureGa4, LectureGsc, ProprietesGoogle, SouciGoogle, Trafic } from "../commun/types.ts";
import type { Env } from "./env.ts";
import { expurger, liste, objet, texteDe, type Objet } from "./moteurs/commun.ts";
import { Refus } from "./refus.ts";
import { chiffrer, dechiffrer, empreinte, jetonAleatoire, signer, verifierSignature } from "./securite/jetons.ts";

export const PORTEE_GSC = "https://www.googleapis.com/auth/webmasters.readonly";
export const PORTEE_GA4 = "https://www.googleapis.com/auth/analytics.readonly";
const DELAI = 20_000;
const TAILLE_MAX = 4_000_000;
/** Temps laissé à la personne pour donner son accord chez Google. */
const DUREE_ACCORD = 10 * 60_000;

export class ErreurGoogle extends Error {
  readonly code: SouciGoogle;
  constructor(code: SouciGoogle, detail = "") {
    super(`${code} ${expurger(detail)}`.trim());
    this.code = code;
  }
}

type Cles = { id: string; secret: string };
export function clesGoogle(env: Env): Cles | null {
  const [id, secret] = [env.GOOGLE_CLIENT_ID?.trim(), env.GOOGLE_CLIENT_SECRET?.trim()];
  return id && secret ? { id, secret } : null;
}
function exigerCles(env: Env): Cles {
  const cles = clesGoogle(env);
  if (!cles) throw new Refus(409, "google", "Les secrets GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET manquent chez Cloudflare.");
  return cles;
}

function interpreter(statut: number, corps: unknown): ErreurGoogle {
  const { error, error_description } = objet(corps);
  // Le service des jetons répond { error: "invalid_grant" }, les autres { error: { message, status, details } }.
  if (typeof error === "string") return new ErreurGoogle(error === "invalid_grant" ? "rompue" : error === "invalid_client" || error === "unauthorized_client" || error === "redirect_uri_mismatch" ? "configuration" : "indisponible", `${error} ${texteDe(error_description)}`);
  const message = texteDe(objet(error).message);
  const indice = `${message} ${JSON.stringify(objet(error).details ?? objet(error).errors ?? "")}`;
  if (/SERVICE_DISABLED|accessNotConfigured|has not been used in project/.test(indice)) return new ErreurGoogle("api", message);
  if (/ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(indice)) return new ErreurGoogle("portee", message);
  if (statut === 429 || /quotaExceeded|rateLimitExceeded|RESOURCE_EXHAUSTED/.test(indice)) return new ErreurGoogle("debit", message);
  if (statut === 401) return new ErreurGoogle("rompue", message);
  if (statut === 403 || statut === 404) return new ErreurGoogle("acces", message);
  return new ErreurGoogle("indisponible", `${statut} ${message}`);
}

/** Les hôtes sont écrits en dur par les appelants : un jeton ne part jamais ailleurs, et une redirection n'est pas suivie. */
async function appeler(url: string, options: RequestInit): Promise<Objet> {
  let reponse: Response;
  try {
    reponse = await fetch(url, { ...options, redirect: "manual", signal: AbortSignal.timeout(DELAI) });
  } catch {
    throw new ErreurGoogle("indisponible");
  }
  if (reponse.status >= 300 && reponse.status < 400) throw new ErreurGoogle("indisponible", "Redirection refusée");
  if (Number(reponse.headers.get("content-length") ?? 0) > TAILLE_MAX) throw new ErreurGoogle("indisponible", "Réponse trop volumineuse");
  const json: unknown = await reponse.json().catch(() => null);
  if (!reponse.ok) throw interpreter(reponse.status, json);
  if (json === null) throw new ErreurGoogle("indisponible", "Réponse illisible");
  return objet(json);
}
const JETONS = "https://oauth2.googleapis.com/token";
const formulaire = (champs: Record<string, string>): RequestInit => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(champs).toString() });
const lire = (url: string, acces: string, corps?: unknown): Promise<Objet> => appeler(url, {
  headers: { authorization: `Bearer ${acces}`, ...(corps !== undefined && { "content-type": "application/json" }) },
  ...(corps !== undefined && { method: "POST", body: JSON.stringify(corps) }),
});

// Accord

/** Lié à la session qui l'a demandé : un accord donné par quelqu'un d'autre ne peut pas être glissé dans cette application. */
const messageEtat = (sessionId: string, expire: string, alea: string): string => `etat ${sessionId} ${expire} ${alea}`;
const verificateur = (env: Env, alea: string): Promise<string> => signer(env.SECRET_APPLICATION!, "google", `pkce ${alea}`);

export async function adresseAccord(env: Env, retour: string, sessionId: string, maintenant: number): Promise<string> {
  const { id } = exigerCles(env);
  const [expire, alea] = [String(maintenant + DUREE_ACCORD), jetonAleatoire(16)];
  const etat = `${expire}.${alea}.${await signer(env.SECRET_APPLICATION!, "google", messageEtat(sessionId, expire, alea))}`;
  const adresse = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  adresse.search = new URLSearchParams({
    client_id: id, redirect_uri: retour, response_type: "code", scope: `${PORTEE_GSC} ${PORTEE_GA4}`, state: etat,
    // Sans "offline" ni "consent", Google ne rend pas le jeton durable qui permet de relire les chiffres demain.
    access_type: "offline", prompt: "consent",
    code_challenge_method: "S256", code_challenge: await empreinte(await verificateur(env, alea)),
  }).toString();
  return adresse.href;
}

export type Accord = { jeton: string; gsc: boolean; ga4: boolean };
export async function conclureAccord(env: Env, retour: string, sessionId: string, recu: { code: string; etat: string }, maintenant: number): Promise<Accord> {
  const cles = exigerCles(env);
  const [expire = "", alea = "", signature = ""] = recu.etat.split(".");
  if (!(await verifierSignature(env.SECRET_APPLICATION!, "google", messageEtat(sessionId, expire, alea), signature)) || Number(expire) < maintenant) {
    throw new Refus(409, "google", "Cet accord a expiré ou vient d'une autre session. Reliez Google à nouveau.");
  }
  const rendu = await appeler(JETONS, formulaire({
    grant_type: "authorization_code", code: recu.code, redirect_uri: retour, client_id: cles.id, client_secret: cles.secret, code_verifier: await verificateur(env, alea),
  }));
  const jeton = texteDe(rendu.refresh_token);
  // Google laisse décocher chaque accès : seul compte ce qui a été accordé.
  const portees = texteDe(rendu.scope).split(" ");
  const [gsc, ga4] = [portees.includes(PORTEE_GSC), portees.includes(PORTEE_GA4)];
  if (!jeton || (!gsc && !ga4)) throw new Refus(409, "google", "Google n'a accordé aucun accès. Recommencez et cochez les deux cases, Search Console et Analytics.");
  return { jeton: await chiffrer(env.SECRET_APPLICATION!, jeton), gsc, ga4 };
}

/** Un jeton d'accès vaut une heure. Il sert à la lecture en cours et ne s'enregistre nulle part. */
export async function ouvrirAcces(env: Env, jetonChiffre: string): Promise<string> {
  const cles = clesGoogle(env);
  if (!cles) throw new ErreurGoogle("configuration");
  const jeton = await dechiffrer(env.SECRET_APPLICATION!, jetonChiffre);
  if (!jeton) throw new ErreurGoogle("rompue", "Jeton indéchiffrable");
  const rendu = await appeler(JETONS, formulaire({ grant_type: "refresh_token", refresh_token: jeton, client_id: cles.id, client_secret: cles.secret }));
  const acces = texteDe(rendu.access_token);
  if (!acces) throw new ErreurGoogle("indisponible", "Aucun jeton d'accès");
  return acces;
}

/** Retire l'accès chez Google. Un échec n'empêche pas d'oublier le jeton ici. */
export async function revoquer(env: Env, jetonChiffre: string): Promise<boolean> {
  const jeton = await dechiffrer(env.SECRET_APPLICATION!, jetonChiffre);
  if (!jeton) return false;
  try {
    const reponse = await fetch("https://oauth2.googleapis.com/revoke", { ...formulaire({ token: jeton }), redirect: "manual", signal: AbortSignal.timeout(DELAI) });
    return reponse.ok;
  } catch {
    return false;
  }
}

// Propriétés

export const SITE_GSC = /^(sc-domain:[a-z0-9.-]{3,253}|https?:\/\/[^\s"<>]{3,300})$/i;
export const PROPRIETE_GA4 = /^properties\/\d{1,20}$/;

async function listerGsc(acces: string): Promise<string[]> {
  const { siteEntry } = await lire("https://www.googleapis.com/webmasters/v3/sites", acces);
  return liste(siteEntry).map(objet).filter((s) => s.permissionLevel !== "siteUnverifiedUser").map((s) => texteDe(s.siteUrl)).filter((s) => SITE_GSC.test(s)).sort();
}
async function listerGa4(acces: string): Promise<ProprietesGoogle["ga4"]> {
  const proprietes: ProprietesGoogle["ga4"] = [];
  let suite = "";
  // Mille comptes Analytics suffisent, et bornent le nombre d'appels.
  for (let page = 0; page < 5; page++) {
    const rendu = await lire(`https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200${suite && `&pageToken=${encodeURIComponent(suite)}`}`, acces);
    for (const compte of liste(rendu.accountSummaries).map(objet)) {
      for (const p of liste(compte.propertySummaries).map(objet)) {
        if (PROPRIETE_GA4.test(texteDe(p.property))) proprietes.push({ id: texteDe(p.property), nom: texteDe(p.displayName).slice(0, 120), compte: texteDe(compte.displayName).slice(0, 120) });
      }
    }
    suite = texteDe(rendu.nextPageToken);
    if (!suite) break;
  }
  return proprietes.sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
}
export const souciDe = (erreur: unknown): SouciGoogle => {
  if (!(erreur instanceof ErreurGoogle)) throw erreur;
  console.error(JSON.stringify({ evenement: "google", message: erreur.message }));
  return erreur.code;
};
/** Une source en panne ne cache pas l'autre. */
export async function lesDeux<A, B>(gsc: Promise<A> | null, ga4: Promise<B> | null): Promise<{ gsc: A | null; ga4: B | null; soucis: ProprietesGoogle["soucis"] }> {
  const [a, b] = await Promise.allSettled([gsc, ga4]);
  return {
    gsc: a.status === "fulfilled" ? a.value : null, ga4: b.status === "fulfilled" ? b.value : null,
    soucis: { ...(a.status === "rejected" && { gsc: souciDe(a.reason) }), ...(b.status === "rejected" && { ga4: souciDe(b.reason) }) },
  };
}
export async function listerProprietes(acces: string, portees: { gsc: boolean; ga4: boolean }): Promise<ProprietesGoogle> {
  const { gsc, ga4, soucis } = await lesDeux(portees.gsc ? listerGsc(acces) : null, portees.ga4 ? listerGa4(acces) : null);
  return { gsc: gsc ?? [], ga4: ga4 ?? [], soucis: { ...(!portees.gsc && { gsc: "portee" as const }), ...(!portees.ga4 && { ga4: "portee" as const }), ...soucis } };
}

// Search Console

const compte = (valeur: unknown): number => { const n = Number(valeur); return Number.isFinite(n) && n > 0 ? n : 0; };

export async function lireGsc(acces: string, site: string, f: Fenetre): Promise<LectureGsc> {
  const demander = async (corps: Objet): Promise<Array<{ cle: string; clics: number; affichages: number }>> => {
    const { rows } = await lire(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, acces, { type: "web", ...corps });
    return liste(rows).map(objet).map((l) => ({ cle: texteDe(liste(l.keys)[0]), clics: compte(l.clicks), affichages: compte(l.impressions) }));
  };
  // Avant ce jour, Google n'a pas de chiffres : une période d'avant à moitié vide ferait croire à une hausse.
  const comparable = f.avantDu >= DEBUT_IA_GOOGLE;
  const [parJour, parPage, recherche] = await Promise.all([
    demander({ startDate: comparable ? f.avantDu : f.du, endDate: f.au, scope: "generativeAi", dimensions: ["date"], rowLimit: 500 }),
    demander({ startDate: f.du, endDate: f.au, scope: "generativeAi", dimensions: ["page"], rowLimit: 250 }),
    demander({ startDate: f.du, endDate: f.au }),
  ]);
  const jours = new Map(parJour.map((l) => [l.cle, l]));
  const avant = parJour.filter((l) => l.cle < f.du);
  return {
    jours: joursDe(f.du, f.au).map((j) => [j, jours.get(j)?.affichages ?? 0, jours.get(j)?.clics ?? 0]),
    avant: comparable ? { affichages: avant.reduce((t, l) => t + l.affichages, 0), clics: avant.reduce((t, l) => t + l.clics, 0) } : null,
    recherche: recherche[0]?.clics ?? 0,
    pages: parPage.filter((l) => l.cle.length <= 600).map((l) => [l.cle, l.affichages, l.clics]),
  };
}

// Google Analytics

type Ligne = { d: string[]; m: number[] };
const lignesDe = (rapport: unknown): Ligne[] => liste(objet(rapport).rows).map(objet).map((l) => ({
  d: liste(l.dimensionValues).map((v) => texteDe(objet(v).value)), m: liste(l.metricValues).map((v) => compte(objet(v).value)),
}));
const VIDE: Trafic = { visites: 0, engagees: 0, conversions: 0, revenu: 0 };
const ajouter = (a: Trafic, m: number[]): Trafic => ({ visites: a.visites + (m[0] ?? 0), engagees: a.engagees + (m[1] ?? 0), conversions: a.conversions + (m[2] ?? 0), revenu: a.revenu + (m[3] ?? 0) });
const MESURES = ["sessions", "engagedSessions", "keyEvents", "totalRevenue"].map((name) => ({ name }));
/**
 * Le canal "AI Assistant" de Google n'existe que depuis mai 2026 et sa liste n'est pas publiée. La source de la visite rattrape
 * les assistants que Google classe ailleurs et les visites plus anciennes.
 */
const VENUES_DES_IA = { orGroup: { expressions: [
  { filter: { fieldName: "sessionSource", stringFilter: { matchType: "PARTIAL_REGEXP", value: SOURCES_IA, caseSensitive: false } } },
  { filter: { fieldName: "sessionDefaultChannelGroup", stringFilter: { matchType: "EXACT", value: "AI Assistant" } } },
] } };

export async function lireGa4(acces: string, propriete: string, f: Fenetre): Promise<LectureGa4> {
  if (!PROPRIETE_GA4.test(propriete)) throw new ErreurGoogle("acces");
  const dimensions = (...noms: string[]) => noms.map((name) => ({ name }));
  const maintenant = [{ startDate: f.du, endDate: f.au }];
  const plusDeVisites = [{ metric: { metricName: "sessions" }, desc: true }];
  const { reports } = await lire(`https://analyticsdata.googleapis.com/v1beta/${propriete}:batchRunReports`, acces, { requests: [
    { dateRanges: [{ startDate: f.avantDu, endDate: f.au }], dimensions: dimensions("date", "sessionSource"), metrics: MESURES, dimensionFilter: VENUES_DES_IA, limit: "4000", orderBys: plusDeVisites },
    { dateRanges: maintenant, metrics: MESURES },
    { dateRanges: maintenant, dimensions: dimensions("hostName", "landingPage"), metrics: MESURES, dimensionFilter: VENUES_DES_IA, limit: "250", orderBys: plusDeVisites },
    { dateRanges: maintenant, dimensions: dimensions("eventName"), metrics: [{ name: "keyEvents" }], dimensionFilter: VENUES_DES_IA, limit: "8",
      metricFilter: { filter: { fieldName: "keyEvents", numericFilter: { operation: "GREATER_THAN", value: { int64Value: "0" } } } }, orderBys: [{ metric: { metricName: "keyEvents" }, desc: true }] },
  ] });
  const [parJour, site, pages, evenements] = liste(reports);
  const jours = new Map<string, number>();
  const assistants = new Map<AssistantId, Trafic & { avant: number }>();
  let avant = VIDE;
  for (const { d, m } of lignesDe(parJour)) {
    const jour = (d[0] ?? "").replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3");
    const id = assistantDe(d[1] ?? "");
    const deja = assistants.get(id) ?? { ...VIDE, avant: 0 };
    if (jour < f.du) {
      avant = ajouter(avant, m);
      assistants.set(id, { ...deja, avant: deja.avant + (m[0] ?? 0) });
    } else {
      jours.set(jour, (jours.get(jour) ?? 0) + (m[0] ?? 0));
      assistants.set(id, { ...ajouter(deja, m), avant: deja.avant });
    }
  }
  return {
    jours: joursDe(f.du, f.au).map((j) => [j, jours.get(j) ?? 0]),
    assistants: [...assistants].map(([id, t]) => ({ id, ...t })).sort((a, b) => b.visites - a.visites || b.avant - a.avant),
    avant,
    site: ajouter(VIDE, lignesDe(site)[0]?.m ?? []),
    // Analytics écrit "(not set)" quand la visite n'a pas de première page.
    pages: lignesDe(pages).filter(({ d }) => d[1]?.startsWith("/") && d[1].length <= 600).map(({ d, m }) => [d[0]!, d[1]!.split("?")[0]!, m[0] ?? 0, m[2] ?? 0]),
    evenements: lignesDe(evenements).map(({ d, m }) => [(d[0] ?? "").slice(0, 80), m[0] ?? 0]),
    devise: texteDe(objet(objet(site).metadata).currencyCode).slice(0, 3),
  };
}
