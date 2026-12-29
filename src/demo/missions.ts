// Prendre une mission, dire qu'elle est en ligne, fixer un objectif, suivre une action du plan : dans la démonstration, l'effet se voit et s'oublie en fermant la page.

import type { LigneClient, LignePlan, MesureMission, Mission, Objectif, Piste, RepereAction, StatutAction, VueAffirmations, VueMissions, VuePlan, VueTerrain } from "../commun/types.ts";

const vues = new Map<string, VueMissions>();
const objectifs = new Map<string, Objectif | null>();
const plans = new Map<string, VuePlan>();
const faites = new Map<string, RepereAction[]>();
const affirmations = new Map<string, VueAffirmations>();
type Lire = (chemin: string) => Promise<unknown>;

/** Le départ que le serveur noterait : la question visée, et toutes les autres en témoin. */
function mesurer(p: Piste, t: VueTerrain): MesureMission {
  const manche = t.manches.at(-1)!;
  const [siennes, autres] = [t.cases.filter((c) => c.question === p.question?.id), t.cases.filter((c) => c.question !== p.question?.id)];
  const somme = (cle: "n" | "nomme"): number => autres.reduce((s, c) => s + c[cle], 0);
  return {
    date: manche.date, releve: manche.releve, k: p.k, n: p.n, traits: siennes.map((c) => c.traits).join(""), moteurs: Object.fromEntries(siennes.map((c) => [c.moteur, [c.nomme, c.n]])),
    cases: p.question ? [siennes.filter((c) => c.passe.endsWith("t")).length, siennes.length] : null, temoin: p.question ? [somme("nomme"), somme("n")] : null,
  };
}

type SaisiePlan = { cle: string; statut: StatutAction; responsable: string | null; echeance: number | null; etapes: number[]; note: string | null };
async function suivre(client: string, chemin: string, corps: SaisiePlan, lire: Lire): Promise<unknown> {
  const v = plans.get(client) ?? structuredClone((await lire(`/api/clients/${client}/plan`)) as VuePlan);
  plans.set(client, v);
  const l = v.lignes.find((x) => x.cle === corps.cle)!;
  const avant: LignePlan["suivi"] = l.suivi;
  const siennes = (faites.get(client) ?? []).filter((r) => r.cle !== corps.cle || r.le !== avant?.le);
  if (chemin.endsWith("/annuler")) {
    l.suivi = { ...avant!, statut: "a_faire", le: Date.now() };
    faites.set(client, siennes);
    return { fait: true };
  }
  const change = avant?.statut !== corps.statut;
  l.suivi = { statut: corps.statut, responsable: v.equipe.find((p) => p.id === corps.responsable) ?? null, echeance: corps.echeance, etapes: [...corps.etapes].sort(), note: corps.note, par: "Camille", le: change ? Date.now() : avant!.le };
  if (change && corps.statut === "faite") faites.set(client, [{ le: l.suivi.le, cle: l.cle, titre: null }, ...(faites.get(client) ?? [])]);
  return { fait: true };
}

/** Rend la réponse du serveur, ou rien quand l'adresse n'est pas une mission ni un objectif. */
export async function agir(client: string, methode: string, chemin: string, corps: unknown, lire: Lire): Promise<unknown> {
  const base = `/api/clients/${client}`;
  const terrain = async (): Promise<VueTerrain> => (await lire(`${base}/terrain`)) as VueTerrain;
  if (chemin === `${base}/objectif`) {
    const { cible, echeance } = (corps ?? {}) as { cible: number; echeance: number };
    const { manches, objectif } = await terrain();
    const actuel = objectifs.has(client) ? objectifs.get(client)! : objectif;
    objectifs.set(client, methode === "DELETE" ? null : { ...(actuel ?? { depart: manches.at(-1)!.tenues, cree: Date.now() }), cible, echeance, atteint: null });
    return { fait: true };
  }
  if (chemin.startsWith(`${base}/plan`)) return suivre(client, chemin, corps as SaisiePlan, lire);
  if (chemin.startsWith(`${base}/affirmations/`) && methode === "PATCH") {
    const v = affirmations.get(client) ?? structuredClone((await lire(`${base}/affirmations`)) as VueAffirmations);
    affirmations.set(client, v);
    v.lignes.find((l) => chemin.endsWith(`/${l.id}`))!.ecartee = (corps as { ecartee: boolean }).ecartee;
    return { fait: true };
  }
  if (!chemin.startsWith(`${base}/missions`)) return undefined;
  const v = vues.get(client) ?? structuredClone((await lire(`${base}/missions`)) as VueMissions);
  vues.set(client, v);
  if (methode === "POST") {
    const { genre, titre, note, questionId, domaine, url } = corps as { genre: Piste["genre"]; titre: string; note: string | null; questionId?: string; domaine?: string; url?: string };
    const p = v.pistes.find((x) => x.genre === genre && (questionId ? x.question?.id === questionId : url ? x.url === url : domaine ? x.domaine === domaine : true))!;
    v.pistes = v.pistes.filter((x) => x !== p);
    const mission: Mission = {
      id: `prise-${v.missions.length + 1}`, genre, titre, note, statut: "en_cours", question: p.question, domaine: p.domaine, url: p.url, moteur: genre === "acces" ? p.moteurs[0]! : null,
      par: "Camille", cree: Date.now(), fait: null, clos: null, depart: mesurer(p, await terrain()), mesures: [],
    };
    v.missions = [mission, ...v.missions];
    return { id: mission.id };
  }
  const mission = v.missions.find((m) => chemin.endsWith(`/${m.id}`))!;
  const { action } = corps as { action: "faite" | "reprendre" | "abandonner" };
  if (action === "faite") Object.assign(mission, { statut: "a_verifier", fait: Date.now() });
  else if (action === "abandonner") Object.assign(mission, { statut: "abandonnee", clos: Date.now() });
  else Object.assign(mission, { statut: "en_cours", fait: null, clos: null, depart: mission.mesures.at(-1) ?? mission.depart, mesures: [] });
  return { fait: true };
}

const compter = (v: VueMissions): NonNullable<NonNullable<LigneClient["jeu"]>["missions"]> => ({
  enCours: v.missions.filter((m) => m.statut === "en_cours").length, aVerifier: v.missions.filter((m) => m.statut === "a_verifier").length,
});

/** Repose les gestes du visiteur sur ce que le serveur avait répondu. */
export function reporter(chemin: string, donnees: unknown): unknown {
  const [, client = "", page] = /^\/api\/clients(?:\/([a-z]+)\/(terrain|missions|plan|reperes|affirmations))?$/.exec(chemin) ?? [];
  if (page === "missions") return vues.get(client) ?? donnees;
  if (page === "plan") return plans.get(client) ?? donnees;
  if (page === "affirmations") return affirmations.get(client) ?? donnees;
  if (page === "reperes") return [...(faites.get(client) ?? []), ...(donnees as RepereAction[])];
  if (page === "terrain") {
    const v = vues.get(client);
    return {
      ...(donnees as VueTerrain), ...(objectifs.has(client) && { objectif: objectifs.get(client)! }),
      ...(v && { missions: v.missions.flatMap((m) => (m.question && (m.statut === "en_cours" || m.statut === "a_verifier") ? [{ id: m.id, question: m.question.id, statut: m.statut }] : [])) }),
    } satisfies VueTerrain;
  }
  if (chemin !== "/api/clients") return donnees;
  return (donnees as LigneClient[]).map((c) => (c.jeu ? {
    ...c, jeu: { ...c.jeu, ...(objectifs.has(c.id) && { objectif: objectifs.get(c.id)! }), ...(vues.has(c.id) && { missions: compter(vues.get(c.id)!) }) },
  } : c));
}
