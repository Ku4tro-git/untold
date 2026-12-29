// Le plan d'actions : ce qui freine la marque dans les réponses, en quelques recommandations classées. Des règles fixes sur
// les mesures déjà prises, sans appel payant. Le détail des cibles reste dans les missions : ici, on les compte.

import { MOTEURS, type MoteurId } from "../commun/moteurs.ts";
import { comparer } from "../commun/statistiques.ts";
import type { Motif } from "../commun/sentiment.ts";
import { genreDe, type Genre } from "../commun/typologie.ts";
import type { Piste, Recommandation, StatutAction, VuePlan } from "../commun/types.ts";
import { DERNIERE_MANCHE, estAcquise, versControle, versDerniere } from "./manches.ts";
import { cleCible, OUVERTE, type LigneMission } from "./missions.ts";
import { calculerAffirmations } from "./sentiment.ts";
import { QUESTIONS, type Client, type LigneQuestion } from "./vues.ts";

const JOUR = 86_400_000;
/** Un même reproche, une même recherche reviennent sur plusieurs relevés : un seul en montre trop peu. */
const RECUL_TONS = 90 * JOUR;
const RECUL_RECHERCHES = 30 * JOUR;
/** Par règle, au plus. Une longue liste ne dit plus par où commencer. */
const PAR_REGLE = 3;

export type Plan = { releve: number | null; recommandations: Recommandation[] };

const somme = <T>(liste: T[], lire: (element: T) => number): number => liste.reduce((t, e) => t + lire(e), 0);

export async function calculerPlan(db: D1Database, client: Client, pistes: Piste[], maintenant: number): Promise<Plan> {
  const lier = (sql: string, ...plus: unknown[]): D1PreparedStatement => db.prepare(sql).bind(client.id, ...plus);
  const [dernieres, questions, controles, marques, tons, recherches] = await db.batch([
    lier(DERNIERE_MANCHE), lier(QUESTIONS, null), lier("SELECT contenu FROM acces_robots WHERE client_id = ?1"),
    lier("SELECT domaines FROM marques WHERE client_id = ?1 AND est_client = 1"),
    // Pour chaque motif, la phrase vient du reproche le plus net, puis du plus récent.
    lier(
      `SELECT motif, SUM(ton = 'negatif') AS negatif, COUNT(*) AS n, MAX(cree_le) AS vu, MAX(CASE WHEN place = 1 THEN ton_phrase END) AS phrase, lues FROM (
         SELECT ton, ton_motif AS motif, ton_phrase, cree_le, ROW_NUMBER() OVER (PARTITION BY ton_motif ORDER BY ton = 'negatif' DESC, cree_le DESC, id) AS place,
           (SELECT COUNT(*) FROM reponses WHERE client_id = ?1 AND cree_le > ?2 AND origine = 'api' AND nomme = 1 AND ton IS NOT NULL) AS lues
         FROM reponses WHERE client_id = ?1 AND cree_le > ?2 AND origine = 'api' AND nomme = 1 AND ton IN ('negatif', 'reserve'))
       GROUP BY motif ORDER BY negatif DESC, n DESC, motif`, maintenant - RECUL_TONS),
    lier(
      `SELECT MIN(r.value) AS texte, COUNT(DISTINCT p.id) AS n, COUNT(DISTINCT CASE WHEN p.cite = 1 THEN p.id END) AS cite, MAX(p.cree_le) AS vu
       FROM reponses p, json_each(p.requetes) r WHERE p.client_id = ?1 AND p.cree_le > ?2 AND p.origine = 'api' AND p.recherche = 1
       GROUP BY lower(r.value) HAVING n > 1 ORDER BY n DESC, texte LIMIT 100`, maintenant - RECUL_RECHERCHES),
  ]);
  const derniere = versDerniere(dernieres!.results[0]);
  const domaines = JSON.parse((marques!.results[0] as { domaines: string } | undefined)?.domaines ?? "[]") as string[];
  const controle = versControle((controles!.results[0] as { contenu: string } | undefined)?.contenu, domaines);
  const affirmations = await calculerAffirmations(db, client, maintenant);
  const liste: Array<Recommandation & { poids: number }> = [];
  const ajouter = (r: Pick<Recommandation, "axe" | "k" | "n" | "vu"> & { poids: number; regle: string; sujet?: string; noms?: string[]; genre?: Recommandation["genre"]; cibles?: string[] }): void => {
    const { regle, sujet = "site", noms = [], genre = null, cibles = [], ...reste } = r;
    liste.push({ ...reste, impact: reste.poids >= 0.5 ? "fort" : reste.poids >= 0.2 ? "moyen" : "faible", cle: `${regle}:${sujet}`, sujet, noms, genre: cibles.length > 0 ? genre : null, cibles });
  };
  const deGenre = (genre: Piste["genre"]): Piste[] => pistes.filter((p) => p.genre === genre);

  // Accès : une porte fermée rend le reste inutile chez ce moteur.
  if (domaines.length > 0 && !controle) ajouter({ regle: "verifier", axe: "acces", k: 0, n: 0, vu: maintenant, poids: 3 });
  if (controle?.robots === "illisible") ajouter({ regle: "illisible", axe: "acces", k: 0, n: 0, noms: [controle.domaine], vu: controle.date, poids: 3 });
  for (const p of deGenre("acces")) ajouter({ regle: "robots", sujet: p.moteurs[0]!, axe: "acces", k: p.n - p.k, n: p.n, noms: p.robots, vu: controle?.date ?? 0, poids: 4, genre: "acces", cibles: [p.cle] });
  if (controle && (controle.robots === "lu" || controle.robots === "absent") && controle.plans.length === 0) {
    ajouter({ regle: "plan", axe: "acces", k: 0, n: 0, noms: [controle.domaine], vu: controle.date, poids: 0.05 });
  }

  // Réputation : une critique franche suffit, une réserve doit revenir.
  type LigneTon = { motif: Motif; negatif: number; n: number; vu: number; phrase: string | null; lues: number };
  for (const t of (tons!.results as LigneTon[]).filter((l) => l.negatif > 0 || l.n > 1).slice(0, PAR_REGLE)) {
    ajouter({ regle: "reproche", sujet: t.motif, axe: "reputation", k: t.n, n: t.lues, noms: t.phrase ? [t.phrase] : [], vu: t.vu, poids: (t.negatif > 0 ? 2 : 0.4) + t.n / t.lues });
  }

  // Une erreur prouvée par le site du client se corrige à la source.
  const erreurs = affirmations.lignes.filter((l) => !l.ecartee);
  if (erreurs.length > 0) {
    ajouter({ regle: "affirmations", axe: "reputation", k: erreurs.length, n: affirmations.n, noms: erreurs.slice(0, 3).map((l) => l.phrase), vu: Math.max(...erreurs.map((l) => l.vu)), poids: 2.5 });
  }

  if (derniere) {
    const vu = derniere.manche.date;
    const suivies = new Map((questions!.results as LigneQuestion[]).filter((q) => q.active === 1).map((q) => [q.id, q]));
    const cases = derniere.cases.filter((c) => suivies.has(c.question) && c.n > 0);
    const [k, n] = [somme(cases, (c) => c.nomme), somme(cases, (c) => c.n)];
    const libres = cases.filter((c) => !estAcquise(c)).length;
    const part = (enjeu: number): number => Math.min(1, enjeu / Math.max(1, libres));
    /** Un groupe de cases où la marque est nommée moins qu'ailleurs, au-delà du hasard. */
    const enRetrait = (siennes: typeof cases): { k: number; n: number; retrait: boolean } => {
      const [sk, sn] = [somme(siennes, (c) => c.nomme), somme(siennes, (c) => c.n)];
      const ecart = comparer(sk, sn, k - sk, n - sn);
      return { k: sk, n: sn, retrait: ecart !== null && ecart.net && ecart.points < 0 };
    };

    const desQuestions = deGenre("question");
    const categories = [...Map.groupBy(cases, (c) => suivies.get(c.question)!.theme ?? "")].filter(([theme]) => theme !== "")
      .map(([theme, siennes]) => ({ theme, siennes, ...enRetrait(siennes) })).filter((c) => c.retrait).sort((a, b) => a.k / a.n - b.k / b.n || b.n - a.n).slice(0, PAR_REGLE);
    for (const c of categories) {
      const siennes = desQuestions.filter((p) => suivies.get(p.question!.id)?.theme === c.theme);
      ajouter({ regle: "categorie", sujet: c.theme, axe: "contenu", k: c.k, n: c.n, vu, poids: part(c.siennes.filter((x) => !estAcquise(x)).length), genre: "question", cibles: siennes.map((p) => p.cle) });
    }
    // Aucune catégorie ne se détache : restent les questions où la marque n'est jamais nommée.
    const muettes = desQuestions.filter((p) => p.k === 0);
    if (categories.length === 0 && muettes.length > 0) {
      ajouter({ regle: "questions", axe: "contenu", k: muettes.length, n: new Set(cases.map((c) => c.question)).size, vu, poids: part(somme(muettes, (p) => p.enjeu)), genre: "question", cibles: muettes.map((p) => p.cle) });
    }

    for (const moteur of MOTEURS) {
      const siennes = cases.filter((c) => c.moteur === moteur);
      const lu = enRetrait(siennes);
      if (!lu.retrait) continue;
      ajouter({
        regle: "moteur", sujet: moteur satisfies MoteurId, axe: "contenu", k: lu.k, n: lu.n, vu, poids: part(siennes.filter((c) => !estAcquise(c)).length) * 0.9,
        genre: "question", cibles: desQuestions.filter((p) => p.moteurs.includes(moteur)).map((p) => p.cle),
      });
    }

    const jamais = deGenre("page").filter((p) => p.k === 0);
    if (jamais.length > 0) {
      ajouter({ regle: "pages", axe: "contenu", k: jamais.length, n: somme(jamais, (p) => p.n), noms: jamais.slice(0, 3).map((p) => p.url!), vu, poids: part(Math.max(...jamais.map((p) => p.enjeu))) * 0.8, genre: "page", cibles: jamais.map((p) => p.cle) });
    }

    // Un site compte une fois, même cité dans vingt réponses : c'est un endroit où figurer, pas vingt.
    const parGenre = [...Map.groupBy(deGenre("site"), (p): Genre => genreDe(p.domaine!, null))].sort(([, a], [, b]) => somme(b, (p) => p.enjeu) - somme(a, (p) => p.enjeu)).slice(0, PAR_REGLE);
    for (const [genre, siens] of parGenre) {
      ajouter({ regle: "sites", sujet: genre, axe: "presence", k: siens.length, n: siens.length, noms: siens.slice(0, 3).map((p) => p.domaine!), vu, poids: part(Math.max(...siens.map((p) => p.enjeu))), genre: "site", cibles: siens.map((p) => p.cle) });
    }

    type LigneRecherche = { texte: string; n: number; cite: number; vu: number };
    const lancees = recherches!.results as LigneRecherche[];
    const sansNous = lancees.filter((r) => r.cite === 0);
    if (domaines.length > 0 && sansNous.length > 0) {
      ajouter({ regle: "recherches", axe: "contenu", k: sansNous.length, n: lancees.length, noms: sansNous.slice(0, 3).map((r) => r.texte), vu: Math.max(...sansNous.map((r) => r.vu)), poids: 0.5 * (sansNous.length / lancees.length) });
    }
  }
  return { releve: derniere?.manche.date ?? null, recommandations: liste.sort((a, b) => b.poids - a.poids || (a.cle < b.cle ? -1 : 1)).map(({ poids: _, ...r }) => r) };
}

type LigneAction = { cle: string; statut: StatutAction; responsable_id: string | null; responsable: string | null; echeance: number | null; etapes: string; note: string | null; par: string | null; le: number };

/** Le plan calculé, les missions déjà prises et ce que l'agence a noté, réunis à chaque lecture. */
export async function lirePlan(db: D1Database, client: Client, prochain: number | null, { releve, recommandations }: Plan): Promise<VuePlan> {
  const [missions, actions, equipe, marques] = await db.batch([
    db.prepare(`SELECT genre, question_id, domaine, url, moteur FROM missions WHERE client_id = ?1 AND ${OUVERTE}`).bind(client.id),
    db.prepare("SELECT a.*, u.nom AS responsable FROM plan_actions a LEFT JOIN utilisateurs u ON u.id = a.responsable_id WHERE a.client_id = ?1 ORDER BY a.le DESC").bind(client.id),
    db.prepare("SELECT id, nom FROM utilisateurs WHERE role <> 'client' AND desactive_le IS NULL ORDER BY nom, id LIMIT 100"),
    db.prepare("SELECT domaines FROM marques WHERE client_id = ?1 AND est_client = 1").bind(client.id),
  ]);
  const prises = new Set((missions!.results as LigneMission[]).map(cleCible));
  const suivies = actions!.results as LigneAction[];
  const presentes = new Set(recommandations.map((r) => r.cle));
  return {
    client: { ...client, domaine: (JSON.parse((marques!.results[0] as { domaines: string } | undefined)?.domaines ?? "[]") as string[])[0] ?? null },
    releve, prochain, equipe: equipe!.results as VuePlan["equipe"],
    lignes: recommandations.map(({ cibles, ...r }) => {
      const a = suivies.find((s) => s.cle === r.cle);
      const enMission = cibles.filter((c) => prises.has(c)).length;
      return {
        ...r, pistes: cibles.length - enMission, missions: enMission,
        suivi: a ? { statut: a.statut, responsable: a.responsable_id && a.responsable ? { id: a.responsable_id, nom: a.responsable } : null, echeance: a.echeance, etapes: JSON.parse(a.etapes) as number[], note: a.note, par: a.par, le: a.le } : null,
      };
    }),
    // Une action faite que plus aucune mesure ne justifie est réglée. Écartée, elle n'a plus rien à dire.
    reglees: suivies.filter((a) => a.statut === "faite" && !presentes.has(a.cle)).slice(0, 20).map(({ cle, par, le }) => ({ cle, par, le })),
  };
}
