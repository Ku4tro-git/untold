// Chaque route déclare qui peut l'appeler. Le type l'exige : une route sans droits ne compile pas.

import type { Env } from "./env.ts";
import { interdit, introuvable, nonConnecte, Refus } from "./refus.ts";
import { enJson, ouvrirA, preliminaire } from "./securite/entetes.ts";
import { signer } from "./securite/jetons.ts";
import { verifierPreuve } from "./securite/preuves.ts";
import { endroit, lireCorps, lirePage, verifierProvenance } from "./securite/provenance.ts";
import { DUREE_CONFIRMATION, lireSession, type Role, type Session } from "./securite/sessions.ts";
import type { Lecteur } from "./valider.ts";

/**
 * "public" : sans compte. "session" : toute session, même restreinte à la récupération.
 * Liste de rôles : session complète et rôle présent dans la liste. Un compte client n'atteint une
 * route contenant ":clientId" que pour les sites de son projet.
 */
export type Acces = "public" | "session" | readonly Role[];

export const ADMIN = ["admin"] as const;
export const AGENCE = ["admin", "membre"] as const;
export const TOUS = ["admin", "membre", "client"] as const;

export type Contexte<Corps = unknown, S = Session | null> = {
  env: Env;
  db: D1Database;
  requete: Request;
  url: URL;
  /** Adresse de l'interface. */
  page: URL;
  /** Adresse IP du visiteur, réduite à son début en IPv6. Jamais écrite telle quelle. */
  adresse: string;
  /** Empreinte de la clé du navigateur, vide sur une route qui n'en demande pas. */
  cle: string;
  maintenant: number;
  session: S;
  /** Paramètre d'adresse déclaré dans le chemin. */
  param: (nom: string) => string;
  corps: Corps;
  /** Ajoute une ligne au journal. L'adresse du visiteur n'y figure que sous forme d'empreinte. */
  journal: (action: string, cible?: string | null, auteur?: string) => Promise<D1PreparedStatement>;
};

export type Route = {
  methode: "GET" | "POST" | "PATCH" | "DELETE";
  chemin: string;
  acces: Acces;
  /** Exige une requête signée par la clé du navigateur : toujours avec une session, et pour en ouvrir une. */
  preuve: boolean;
  /** Demande une identité confirmée depuis moins de dix minutes. */
  confirmation: boolean;
  /** Passe par le limiteur strict. */
  sensible: boolean;
  tailleMax: number;
  corps: Lecteur<unknown> | null;
  agir: (contexte: Contexte<never, never>) => Promise<unknown>;
  motif: RegExp;
  noms: string[];
};

type SessionDe<A extends Acces> = A extends "public" ? Session | null : Session;

type Options<A extends Acces, C> = {
  acces: A;
  preuve?: boolean;
  confirmation?: boolean;
  sensible?: boolean;
  tailleMax?: number;
  agir: (contexte: Contexte<C, SessionDe<A>>) => Promise<unknown>;
};

export function route<const A extends Acces, L extends Lecteur<any>>(
  methode: Route["methode"], chemin: string, options: Options<A, ReturnType<L>> & { corps: L },
): Route;
export function route<const A extends Acces>(methode: Route["methode"], chemin: string, options: Options<A, undefined>): Route;
export function route(methode: Route["methode"], chemin: string, options: Options<Acces, never> & { corps?: Lecteur<unknown> }): Route {
  const noms: string[] = [];
  const motif = chemin.replace(/:([a-zA-Z]+)/g, (_, nom: string) => {
    noms.push(nom);
    return "([A-Za-z0-9_-]{1,64})";
  });
  return {
    methode, chemin, noms, motif: new RegExp(`^${motif}$`),
    acces: options.acces, preuve: options.preuve ?? options.acces !== "public", confirmation: options.confirmation ?? false, sensible: options.sensible ?? false,
    tailleMax: options.tailleMax ?? 16_384, corps: options.corps ?? null, agir: options.agir as unknown as Route["agir"],
  };
}

/** JSON déjà prêt, tiré d'une vue calculée. */
export class Brut {
  readonly json: string;
  constructor(json: string) {
    this.json = json;
  }
}

async function limiter(limiteur: RateLimit | undefined, cle: string): Promise<void> {
  if (!limiteur) return;
  const { success } = await limiteur.limit({ key: cle });
  if (!success) throw new Refus(429, "debit", "Trop de requêtes. Patientez une minute.");
}

export async function repondre(requete: Request, env: Env, routes: Route[], maintenant = Date.now()): Promise<Response> {
  // Tant que la provenance n'est pas vérifiée, la réponse part sans autorisation de lecture : le navigateur la garde pour lui.
  let origine: string | null = null;
  const rendre = (reponse: Response): Response => (origine ? ouvrirA(origine, reponse) : reponse);
  try {
    const page = lirePage(env);
    const url = verifierProvenance(requete, page);
    if (requete.method === "OPTIONS") return preliminaire(page.origin);
    origine = page.origin;
    if (!env.SECRET_APPLICATION || env.SECRET_APPLICATION.length < 32) {
      throw new Refus(503, "configuration", "Installation incomplète : le secret SECRET_APPLICATION manque ou est trop court.");
    }
    const adresse = endroit(requete.headers.get("cf-connecting-ip") ?? "locale");

    let choisie: Route | undefined;
    let trouve: RegExpExecArray | null = null;
    let cheminConnu = false;
    for (const candidate of routes) {
      const essai = candidate.motif.exec(url.pathname);
      if (!essai) continue;
      cheminConnu = true;
      if (candidate.methode === requete.method) {
        choisie = candidate;
        trouve = essai;
        break;
      }
    }
    if (!choisie || !trouve) throw cheminConnu ? new Refus(405, "methode", "Action non prévue à cette adresse.") : introuvable();

    // Les limiteurs passent avant toute lecture de la base.
    await limiter(env.LIMITE_GENERALE, adresse);
    if (choisie.sensible) await limiter(env.LIMITE_SENSIBLE, `${adresse} ${choisie.chemin}`);

    const params = new Map(choisie.noms.map((nom, i) => [nom, trouve![i + 1]!]));
    const preuve = choisie.preuve ? await verifierPreuve(requete, url, maintenant) : null;
    const session = choisie.acces === "public" ? null : await lireSession(env, requete, preuve!, maintenant);
    if (choisie.acces !== "public") {
      if (!session) throw nonConnecte();
      if (choisie.acces !== "session") {
        if (session.restreinte) throw new Refus(403, "recuperation", "Choisissez d'abord un nouveau mot de passe.");
        if (!choisie.acces.includes(session.role)) throw interdit();
        // Un compte client qui vise un autre projet reçoit la même réponse que si ce site n'existait pas.
        const vise = params.get("clientId");
        if (session.role === "client" && vise !== undefined && vise !== session.clientId) {
          const permis = session.projetId !== null && await env.DB.prepare("SELECT 1 FROM clients WHERE id = ?1 AND projet_id = ?2").bind(vise, session.projetId).first();
          if (!permis) throw introuvable();
        }
      }
      if (choisie.confirmation && maintenant - session.confirmeeLe > DUREE_CONFIRMATION) {
        throw new Refus(403, "confirmation", "Confirmez votre identité pour continuer.");
      }
    }

    const brut = requete.method === "GET" ? undefined : await lireCorps(requete, choisie.tailleMax);
    const corps = choisie.corps ? choisie.corps(brut, "Données") : undefined;

    const contexte: Contexte = {
      env, db: env.DB, requete, url, page, adresse, cle: preuve?.cle ?? "", maintenant, session, corps,
      param: (nom) => params.get(nom) ?? "",
      journal: async (action, cible = null, auteur) => {
        const trace = (await signer(env.SECRET_APPLICATION!, "adresse", adresse)).slice(0, 10);
        const pays = (requete.cf?.country as string | undefined) ?? null;
        return env.DB.prepare("INSERT INTO journal (cree_le, auteur, action, cible, origine) VALUES (?1, ?2, ?3, ?4, ?5)")
          .bind(maintenant, auteur ?? session?.nom ?? "Visiteur", action, cible, pays ? `${pays} ${trace}` : trace);
      },
    };
    const resultat = await choisie.agir(contexte as Contexte<never, never>);
    return rendre(enJson(resultat instanceof Brut ? resultat.json : (resultat ?? { fait: true })));
  } catch (erreur) {
    if (erreur instanceof Refus) return rendre(enJson({ code: erreur.code, message: erreur.message, ...(erreur.code === "horloge" && { maintenant }) }, erreur.statut));
    // Le détail reste dans les journaux de Cloudflare. Le visiteur n'apprend rien de l'intérieur.
    const message = erreur instanceof Error ? erreur.message : String(erreur);
    console.error(JSON.stringify({ evenement: "erreur", chemin: new URL(requete.url).pathname, message: message.slice(0, 300) }));
    if (/daily row (read|write) limit/i.test(message)) {
      return rendre(enJson({ code: "quota", message: "Le quota gratuit quotidien de la base est atteint. Il se réinitialise à minuit UTC." }, 503));
    }
    return rendre(enJson({ code: "erreur", message: "Une erreur est survenue. Réessayez dans un instant." }, 500));
  }
}
