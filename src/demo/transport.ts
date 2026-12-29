// Remplace le serveur dans la démonstration : lecture de réponses enregistrées, rien n'est gardé.

import type { Avancement, Pointage, Rapport, VueAcces } from "../commun/types.ts";
import type { Methode } from "../interface/transport.ts";
import { appliquer, noter, type Ordre } from "./gestes.ts";
import { agir, reporter } from "./missions.ts";

type Retour = { statut: number; donnees: unknown };
type Fichier = Record<string, unknown>;

const charges = new Map<string, Promise<Fichier>>();
const charger = (nom: string): Promise<Fichier> => {
  let fichier = charges.get(nom);
  if (!fichier) charges.set(nom, (fichier = fetch(`donnees/${nom}.json`).then((r) => r.json() as Promise<Fichier>)));
  return fichier;
};

const bon = (donnees: unknown): Retour => ({ statut: 200, donnees });
const refus = (message: string, statut = 409): Retour => ({ statut, donnees: { code: "demo", message } });

/** Relevé simulé : les traits du dernier relevé arrivent peu à peu. */
let simulation: { client: string; debut: number; arrete: boolean } | null = null;

const FICHIERS: Record<string, string> = { pages: "sources", questions: "questions", pointage: "pointage", ordre: "ordre", sources: "sources", recherches: "recherches", verbatims: "verbatims", ecart: "ecart", terrain: "jeu", trophees: "jeu", missions: "jeu", plan: "jeu", reperes: "jeu", affirmations: "jeu", sentiment: "sentiment", performance: "performance" };
/** Une vue enregistrée. Deux vues identiques ne le sont qu'une fois : la seconde renvoie à la première. */
async function lire(chemin: string): Promise<unknown> {
  const [, client, page] = /^\/api\/clients\/([a-z]+)(?:\/([a-z]+))?/.exec(chemin) ?? [];
  const contenu = await charger(client ? `${client}-${FICHIERS[page ?? ""] ?? "fiche"}` : "general").catch(() => ({}) as Fichier);
  const vue = contenu[chemin] as { voir?: string } | undefined;
  return vue?.voir ? contenu[vue.voir] : vue;
}

async function avancement(client: string, enregistre: Avancement): Promise<Avancement> {
  if (simulation?.client !== client) return enregistre;
  const pointage = await lire(`/api/clients/${client}/pointage?periode=dernier&moteur=tous`) as Pointage;
  const moteurs = enregistre.moteurs.map((m) => ({ ...m, traits: pointage.questions.map((q) => q.cases[m.moteur]?.traits ?? "").join("") }));
  const recues = Math.floor((Date.now() - simulation.debut) / 450);
  const vus = moteurs.map((m) => ({ ...m, traits: m.traits.slice(0, recues) }));
  const faites = vus.reduce((t, m) => t + m.traits.length, 0);
  const prevues = moteurs.reduce((t, m) => t + m.prevues, 0);
  const fini = faites >= prevues || simulation.arrete;
  return {
    releve: { ...enregistre.releve!, id: "simulation", cree: simulation.debut, termine: fini ? Date.now() : null, statut: fini ? "termine" : "encours", origine: "manuel", prevues },
    faites, attente: prevues - faites, echecs: 0, erreurs: [], moteurs: vus,
  };
}

export async function transporter(methode: Methode, chemin: string, corps?: unknown): Promise<Retour> {
  const client = /^\/api\/clients\/([a-z]+)/.exec(chemin)?.[1];
  if (methode === "GET") {
    const nom = chemin.startsWith("/api/journal") ? "/api/journal" : chemin.startsWith("/api/depenses") ? "/api/depenses" : decodeURIComponent(/\/(pointage|sources)\?/.test(chemin) ? chemin : chemin.replace(/&comparer=[^&]*/, ""));
    const donnees = await lire(nom);
    if (donnees === undefined) return refus("La démonstration ne garde pas ce détail pour ces filtres.", 404);
    if (client && chemin.endsWith("/avancement")) return bon(await avancement(client, donnees as Avancement));
    if (client && chemin.includes("/pointage?")) return bon(appliquer(structuredClone(donnees as Pointage), await lire(nom.replace("/pointage?", "/ordre?").replace(/&comparer=.*/, "")) as Ordre));
    return bon(structuredClone(reporter(nom, donnees)));
  }
  if (chemin === "/api/deconnexion") return bon({ fait: true });
  if (chemin === "/api/rapport") {
    const { periode } = corps as { periode: string };
    const pointage = await lire(`/api/clients/tessandrel/pointage?periode=${periode}&moteur=tous`) as Pointage;
    return bon({ agence: "Agence Lisière", expire: Date.now() + 30 * 86_400_000, pointage: { ...pointage, geo: null } } satisfies Rapport);
  }
  if (client && methode === "POST" && chemin.endsWith("/releves")) {
    simulation = { client, debut: Date.now(), arrete: false };
    return bon({ id: "simulation", prevues: 0 });
  }
  if (client && methode === "DELETE" && chemin.includes("/releves/")) {
    if (simulation) simulation.arrete = true;
    return bon({ fait: true });
  }
  if (client && methode === "POST" && chemin.endsWith("/acces")) return bon((await lire(`/api/clients/${client}/acces`) as VueAcces).controle);
  const joue = client && await agir(client, methode, chemin, corps, lire);
  if (joue) return bon(joue);
  const ecarte = /\/concurrents-geo\/([\w-]+)$/.exec(chemin)?.[1];
  if (client && ecarte) {
    noter(ecarte, (corps as { ecarte: boolean }).ecarte ? "ecartee" : "remise");
    return bon({ fait: true });
  }
  if (client && methode === "POST" && chemin.endsWith("/marques")) {
    // Seul un nom déjà relevé peut être suivi ici : un nom nouveau demanderait de relire toutes les réponses.
    const pointages = Object.entries(await charger(`${client}-pointage`)).filter(([c]) => c.includes("/pointage?")).map(([, p]) => p as Partial<Pointage>);
    const connue = pointages.flatMap((p) => p.geo?.marques ?? []).find((m) => m.nom === (corps as { nom: string }).nom);
    if (connue) {
      noter(connue.id, "suivie");
      return bon({ fait: true });
    }
  }
  if (chemin.startsWith("/api/reglages/cles/")) return bon({ valide: true, code: null });
  return refus("Dans la démonstration, rien n'est enregistré.");
}
