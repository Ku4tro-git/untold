// Les trophées d'un site. Aucun ne se gagne par un clic : l'arbitrage les trouve dans les réponses reçues, et recopie la
// phrase qui prouve chacun de ceux qu'une phrase peut prouver.

import { ABSENTE, robotsDeReponse, type GenreTrophee } from "../commun/jeu.ts";
import { sansAccent } from "../commun/mots.ts";
import { MOTEURS, type MoteurId } from "../commun/moteurs.ts";
import { comparer } from "../commun/statistiques.ts";
import type { ControleAcces, Manche, Trophee, VueTrophees } from "../commun/types.ts";
import { estAcquise, type CaseJouee, type Histoire, type Relecture } from "./manches.ts";
import { identifiant } from "./securite/jetons.ts";

/**
 * La réponse qui prouvait un trophée ne le prouve plus : une écriture du nom a été corrigée, un domaine retiré, ou un
 * concurrent déclaré depuis était dans la phrase. Une réponse disparue ne dément rien.
 */
export const DEMENTI = `CASE t.genre WHEN 'premiere_source' THEN p.cite = 0 WHEN 'seul_en_scene' THEN p.nomme = 0 OR json_array_length(p.mentions) <> 1 ELSE p.nomme = 0 END`;

type Contexte = {
  relecture: Relecture;
  /** Manches qu'aucun arbitrage n'avait encore vues. */
  nouvelles: Manche[];
  /** Vrai quand la relecture remonte à la première manche du site. */
  complet: boolean;
  concurrents: Array<{ id: string; nom: string }>;
  questions: Array<{ id: string; theme: string | null }>;
  controle: ControleAcces | null;
  /** Genre et sujet des trophées déjà gagnés. */
  gagnes: ReadonlySet<string>;
};
export type Gain = {
  id: string; genre: GenreTrophee; sujet: string; sujetId: string; gagne: number; releve: string | null; reponse: string | null; preuve: Trophee["preuve"];
};
type LignePreuve = { id: string; question_id: string; texte: string; moteur: MoteurId; extrait: string | null; cree_le: number; releve_id: string };

/** Un nom sans majuscules ni accents, pour reconnaître un concurrent retiré puis remis. */
export const clef = (sujet: string): string => sansAccent(sujet.trim());

/** En dessous, la moitié du terrain ne veut pas dire grand-chose. */
const CASES_MIN = 6;
const REPONSE = `SELECT p.id, p.question_id, q.texte, p.moteur, p.extrait, p.cree_le, p.releve_id FROM reponses p CROSS JOIN questions q ON q.id = p.question_id WHERE p.origine = 'api' AND`;
const tousPermis = (c: ControleAcces | null): number => robotsDeReponse().filter((robot) => c?.regles.some((r) => r.robot === robot && r.permis)).length;
/** Lettre après lettre, en sautant les manches où le moteur n'a rien dit. */
const entendues = (passe: string): string => passe.toLowerCase().replaceAll(ABSENTE, "");

export async function chercherTrophees(db: D1Database, clientId: string, { relecture: { manches, histoires, lecture }, nouvelles, complet, concurrents, questions, controle, gagnes }: Contexte): Promise<Gain[]> {
  const manque = (genre: GenreTrophee, sujetId = "", sujet = ""): boolean => !gagnes.has(`${genre} ${sujetId}`) && !gagnes.has(`${genre} ${clef(sujet)}`);
  const gains: Gain[] = [];
  const constater = (genre: GenreTrophee, gagne: number, releve: string | null, sujet = "", sujetId = ""): void => {
    if (manque(genre, sujetId, sujet) && !gains.some((g) => g.genre === genre && g.sujetId === sujetId)) gains.push({ id: identifiant(), genre, sujet, sujetId, gagne, releve, reponse: null, preuve: null });
  };

  // Ceux qu'une réponse prouve. Leur date est celle de la réponse, ou de la manche qui les confirme.
  const recherches: Array<{ genre: GenreTrophee; date: number | null; requete: D1PreparedStatement }> = [];
  // La toute première réponse se cherche dans l'histoire entière, qui peut compter des dizaines de milliers de lignes : seulement
  // quand les manches relues en contiennent une, donc une fois dans la vie du site, et en s'arrêtant à la première trouvée.
  const remonter = (genre: GenreTrophee, existe: boolean, condition: string): void => {
    if (!existe || !manque(genre)) return;
    recherches.push({ genre, date: null, requete: db.prepare(`${REPONSE} p.client_id = ?1 AND p.version_marques >= ?2 AND ${condition} ORDER BY p.cree_le LIMIT 1`).bind(clientId, lecture) });
  };
  remonter("premier_mot", manches.some((m) => m.nomme > 0), "p.nomme = 1");
  remonter("premiere_source", manches.some((m) => m.cite > 0), "p.cite = 1");
  remonter("seul_en_scene", concurrents.length > 0 && manches.some((m) => m.seul > 0), "p.nomme = 1 AND json_array_length(p.mentions) = 1");

  /** `trouver` rend une case de la manche de rang i quand cette manche fait gagner le trophée. La plus ancienne l'emporte. */
  const montrer = (genre: GenreTrophee, trouver: (i: number) => Histoire | undefined, neuve = false): void => {
    if (!manque(genre)) return;
    for (const [i, manche] of manches.entries()) {
      // Qui mène une case se juge face aux concurrents de la fiche : en retirer un ne doit rien faire gagner sur les manches d'avant.
      if (neuve && !nouvelles.some((m) => m.releve === manche.releve)) continue;
      const h = trouver(i);
      if (!h) continue;
      recherches.push({ genre, date: manche.date, requete: db.prepare(
        // Le signe + écarte l'index du site : celui de la question ne lit que quelques lignes.
        `${REPONSE} +p.client_id = ?1 AND p.question_id = ?2 AND p.cree_le >= ?3 AND p.cree_le < ?4 AND p.releve_id = ?5 AND p.moteur = ?6 AND p.nomme = 1 ORDER BY p.extrait IS NULL, p.cree_le LIMIT 1`,
      ).bind(clientId, h.question, manche.date, manche.fin, manche.releve, h.moteur) });
      return;
    }
  };
  montrer("trois_voix", (i) => {
    const nommees = MOTEURS.map((moteur) => histoires.find((h) => h.moteur === moteur && (h.lues[i]?.[2] ?? 0) > 0));
    return nommees.every(Boolean) ? nommees[0] : undefined;
  });
  // Toutes les cases d'une question pleines à cette manche, et chacune déjà pleine à sa lecture d'avant. Un moteur présent à la
  // manche d'avant et muet à celle-ci laisse la question en suspens : il faut l'entendre pour dire "chez tous".
  const parQuestion = [...Map.groupBy(histoires, (h) => h.question).values()];
  const pleine = (h: Histoire, i: number): boolean => h.lues[i] !== undefined && h.lues[i][1] === h.lues[i][2];
  montrer("carton_plein", (i) => parQuestion.find((cases) => {
    const presentes = cases.filter((h) => h.lues[i]);
    return presentes.length >= 2 && presentes.reduce((n, h) => n + h.lues[i]![1], 0) >= 3 && cases.every((h) => h.lues[i] || !h.lues[i - 1])
      && presentes.every((h) => pleine(h, i) && pleine(h, h.lues.findLastIndex((lue, j) => j < i && lue !== undefined)));
  })?.find((h) => h.lues[i]));
  // Il faut une case prise après avoir été à un concurrent. Une case déjà acquise qu'une seule mauvaise manche a troublée n'est
  // pas retournée. Quand l'histoire est coupée, deux manches d'accord doivent d'abord montrer que le client ne la tenait pas.
  montrer("renversement", (i) => histoires.find((h) => {
    if (!h.mains[i] || h.mains[i - 1]) return false;
    const avant = entendues(h.passe.slice(0, i + 1)).slice(0, -2);
    return avant.includes("a") && (complet || /[^t]{2}/.test(avant));
  }), true);
  const longues = histoires.filter((h) => entendues(h.passe).includes("ttttt"));
  montrer("cinq_de_suite", (i) => longues.find((h) => h.lues[i] && entendues(h.passe.slice(0, i + 1)).endsWith("ttttt")), true);

  // Ceux qui jugent un niveau. Ils dépendent aussi de la fiche (thèmes, concurrents, questions suivies) : seule une manche
  // nouvelle peut les donner, sinon ranger deux questions sous un nouveau thème suffirait.
  const themes = new Map(questions.map((q) => [q.id, q.theme]));
  for (const { releve, date } of nouvelles) {
    const i = manches.findIndex((m) => m.releve === releve);
    concurrents.forEach(({ id, nom }, k) => {
      const devance = (m: Relecture["manches"][number] | undefined): boolean => m !== undefined && m.nomme > m.rivaux[k]! && comparer(m.nomme, m.n, m.rivaux[k]!, m.n)?.net === true;
      // Un concurrent que les moteurs n'ont jamais nommé n'est pas dépassé : il n'est pas dans le jeu.
      if (devance(manches[i - 1]) && devance(manches[i]) && manches.slice(0, i + 1).some((m) => m.rivaux[k]! > 0)) constater("devant", date, releve, nom, id);
    });
    // Ces deux-là attendent que tous les moteurs aient répondu : une panne ne doit pas aider à gagner.
    const posees = new Set(histoires.filter((h) => h.lues[i]).map((h) => h.question));
    const cases = histoires.filter((h) => posees.has(h.question) && (h.veille ?? h.lues.slice(0, i + 1).some(Boolean)));
    for (const [theme, siennes] of Map.groupBy(cases, (h) => themes.get(h.question))) {
      const [rangees, tenu] = [[...new Set(siennes.map((h) => h.question))], siennes.every((h) => h.mains[i])];
      // Le thème se reconnaît à ses questions autant qu'à son nom : le renommer n'en fait pas un autre.
      if (theme && rangees.length >= 2 && tenu) constater("theme", date, releve, theme, rangees.map((q) => q.slice(0, 8)).sort().join(""));
    }
    if (cases.length >= CASES_MIN && cases.filter((h) => h.mains[i]).length * 2 >= cases.length) constater("moitie", date, releve);
  }
  if (controle && tousPermis(controle) === robotsDeReponse().length) constater("portes_ouvertes", controle.date, null);

  if (recherches.length > 0) {
    const lots = await db.batch<LignePreuve>(recherches.map((r) => r.requete));
    recherches.forEach(({ genre, date }, i) => {
      const r = lots[i]!.results[0];
      if (!r) return;
      gains.push({
        id: identifiant(), genre, sujet: "", sujetId: "", gagne: date ?? r.cree_le, releve: r.releve_id, reponse: r.id,
        // Une source citée sans que la marque soit nommée, ou un texte déjà effacé : le trophée tient, sans phrase à montrer.
        preuve: r.extrait ? { questionId: r.question_id, question: r.texte, moteur: r.moteur, extrait: r.extrait, cree: r.cree_le } : null,
      });
    });
  }
  return gains;
}

/** Où en sont les trophées encore à gagner, d'après la dernière manche. */
export function compterProgres({ cases, questions, controle, gagnes, missionOuverte }: {
  cases: CaseJouee[]; questions: Array<{ id: string; theme: string | null }>; controle: ControleAcces | null; gagnes: ReadonlySet<string>; missionOuverte: boolean;
}): VueTrophees["progres"] {
  const progres: VueTrophees["progres"] = {};
  const parQuestion = (liste: CaseJouee[]): Map<string, CaseJouee[]> => Map.groupBy(liste, (c) => c.question);
  const noter = (genre: GenreTrophee, fait: number, sur: number): void => { if (!gagnes.has(`${genre} `)) progres[genre] = [fait, sur]; };
  if (cases.length > 0) {
    noter("trois_voix", MOTEURS.filter((moteur) => cases.some((c) => c.moteur === moteur && c.nomme > 0)).length, MOTEURS.length);
    const part = ([fait, sur]: [number, number]): number => fait / sur;
    const meilleur = (listes: Array<[number, number]>): [number, number] | undefined => listes.sort((a, b) => part(b) - part(a) || b[1] - a[1])[0];
    const plein = meilleur([...parQuestion(cases).values()].filter((siennes) => siennes.length >= 2).map((siennes) => [siennes.filter((c) => c.n > 0 && c.nomme === c.n).length, siennes.length]));
    if (plein) noter("carton_plein", ...plein);
    noter("cinq_de_suite", Math.max(...cases.map((c) => Math.min(5, /t*$/.exec(entendues(c.passe))![0].length))), 5);
    const themes = Map.groupBy(cases, (c) => questions.find((q) => q.id === c.question)?.theme ?? "");
    const theme = meilleur([...themes].filter(([nom, siennes]) => nom && !gagnes.has(`theme ${nom}`) && parQuestion(siennes).size >= 2).map(([, siennes]) => [siennes.filter(estAcquise).length, siennes.length]));
    if (theme) progres.theme = theme;
    if (cases.length >= CASES_MIN) noter("moitie", cases.filter(estAcquise).length, Math.ceil(cases.length / 2));
  }
  if (controle && controle.regles.length > 0) noter("portes_ouvertes", tousPermis(controle), robotsDeReponse().length);
  if (missionOuverte) noter("mission", 0, 1);
  return progres;
}

export type LigneTrophee = { id: string; genre: GenreTrophee; sujet: string; gagne_le: number; releve_id: string | null; preuve: string | null };
/** Un concurrent renommé se montre sous son nom d'aujourd'hui. */
export const TROPHEES = `SELECT t.id, t.genre, COALESCE(b.nom, t.sujet) AS sujet, t.gagne_le, t.releve_id, t.preuve
  FROM trophees t LEFT JOIN marques b ON t.genre = 'devant' AND b.id = t.sujet_id AND b.client_id = t.client_id WHERE t.client_id = ?1`;
/** Le titre d'une mission est un mot de travail de l'agence : un compte client n'en lit que le trophée. */
export const versTrophee = (l: LigneTrophee, interne: boolean): Trophee => ({
  id: l.id, genre: l.genre, sujet: l.sujet === "" || (l.genre === "mission" && !interne) ? null : l.sujet,
  gagne: l.gagne_le, releve: l.releve_id, preuve: l.preuve ? JSON.parse(l.preuve) as Trophee["preuve"] : null,
});
