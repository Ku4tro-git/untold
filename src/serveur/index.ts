import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "./env.ts";
import {
  arreterTout, basePleine, choisirRelectures, cloturer, menage, noterRelecturesRatees, programmer, relire, reserver, traiter, type Paquet, type Tache,
} from "./releves.ts";
import { choisirClassement, classer } from "./classement.ts";
import { arbitrer, choisirArbitrage } from "./jeu.ts";
import { chargerReglages } from "./reglages.ts";
import { repondre } from "./routeur.ts";
import { ENTETES_API } from "./securite/entetes.ts";
import { choisirSentiment, choisirVerification, lireSentiment, verifierAffirmations } from "./sentiment.ts";
import { choisirTri, trier } from "./tri.ts";
import { routesAgence } from "./routes/agence.ts";
import { routesClients } from "./routes/clients.ts";
import { routesCompte } from "./routes/compte.ts";
import { routesGoogle } from "./routes/google.ts";
import { routesJeu } from "./routes/jeu.ts";
import { routesSuivi } from "./routes/suivi.ts";

export const ROUTES = [...routesCompte, ...routesClients, ...routesSuivi, ...routesJeu, ...routesGoogle, ...routesAgence];

/**
 * Point d'entrée interne, joignable seulement depuis ce Worker. Chaque question y est traitée dans
 * sa propre invocation : l'offre gratuite accorde 10 ms de calcul à chacune, plutôt qu'à l'ensemble.
 */
export class Releveur extends WorkerEntrypoint<Env> {
  async traiter(tache: Tache): Promise<void> {
    await traiter(this.env, tache);
  }
  async relire(paquet: Paquet): Promise<void> {
    await relire(this.env.DB, paquet);
  }
  async trier(clientId: string): Promise<void> {
    await trier(this.env.DB, clientId, Date.now());
  }
  async arbitrer(clientId: string): Promise<void> {
    await arbitrer(this.env.DB, clientId);
  }
  async classer(site: { id: string; essai: number }): Promise<void> {
    await classer(this.env, site, Date.now());
  }
  async lireSentiment(clientId: string): Promise<void> {
    await lireSentiment(this.env, clientId, Date.now());
  }
  async verifierAffirmations(clientId: string): Promise<void> {
    await verifierAffirmations(this.env, clientId, Date.now());
  }
}

type Interne = { Releveur: Pick<Releveur, "traiter" | "relire" | "trier" | "arbitrer" | "classer" | "lireSentiment" | "verifierAffirmations"> };

export async function passage(env: Env, interne: Interne["Releveur"], maintenant: number): Promise<void> {
  // Une minute par nuit est réservée au ménage, même quand un relevé est en cours.
  const date = new Date(maintenant);
  if (date.getUTCHours() === 2 && date.getUTCMinutes() === 17) return menage(env, maintenant);
  const octets = await cloturer(env.DB, maintenant);
  await programmer(env, maintenant);
  if (basePleine(env, octets)) return arreterTout(env.DB, maintenant);
  await suivre("classement", await choisirClassement(env.DB), (site) => interne.classer(site));
  await suivre("tri", await choisirTri(env.DB), (clientId) => interne.trier(clientId));
  // Après le tri : un site dont les réponses viennent d'être lues est arbitré dans la même minute.
  await suivre("arbitrage", await choisirArbitrage(env.DB), (clientId) => interne.arbitrer(clientId));
  const parMoteur = Math.min(10, Math.max(1, Number(env.TACHES_PAR_MOTEUR) || 3));
  const reglages = await chargerReglages(env.DB);
  const taches = await reserver(env, reglages, maintenant, parMoteur);
  if (taches.length > 0) {
    await suivre("tache", taches, (tache) => interne.traiter(tache));
    await cloturer(env.DB, Date.now());
    return;
  }
  // Le ton attend que les relevés soient finis : ils passent d'abord, dans le temps comme dans le budget.
  await suivre("sentiment", await choisirSentiment(env, reglages, maintenant), (clientId) => interne.lireSentiment(clientId));
  await suivre("affirmations", await choisirVerification(env, reglages, maintenant), (clientId) => interne.verifierAffirmations(clientId));
  const paquets = await choisirRelectures(env.DB, 15);
  await noterRelecturesRatees(env.DB, await suivre("relecture", paquets, (paquet) => interne.relire(paquet)));
}

/** Lance tout en parallèle, note chaque échec dans les journaux et renvoie ce qui a échoué. */
async function suivre<T>(evenement: string, elements: T[], agir: (element: T) => Promise<void>): Promise<T[]> {
  const issues = await Promise.allSettled(elements.map(agir));
  return elements.filter((_, i) => {
    const issue = issues[i]!;
    if (issue.status === "rejected") console.error(JSON.stringify({ evenement, message: String(issue.reason).slice(0, 300) }));
    return issue.status === "rejected";
  });
}

/** Une personne qui ouvre l'adresse de l'API est renvoyée vers l'application. */
function orienter(requete: Request, env: Env): Response {
  const page = requete.method === "GET" && URL.canParse(env.INTERFACE ?? "") ? env.INTERFACE! : null;
  if (page && page !== requete.url) return new Response(null, { status: 302, headers: { ...ENTETES_API, location: page } });
  return new Response("Introuvable", { status: 404, headers: { ...ENTETES_API, "content-type": "text/plain; charset=utf-8" } });
}

export default {
  fetch: (requete, env) => (new URL(requete.url).pathname.startsWith("/api/") ? repondre(requete, env, ROUTES) : orienter(requete, env)),
  async scheduled(evenement, env, ctx) {
    const { Releveur: interne } = (ctx as unknown as { exports: Interne }).exports;
    await passage(env, interne, evenement.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
