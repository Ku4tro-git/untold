// Enregistre les réponses de la vraie application, remplie avec le scénario fictif, pour la
// démonstration publiée. Les identifiants aléatoires deviennent des noms courts.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { lirePlage, type DateReleve, type DetailQuestion, type FicheClient, type LigneClient, type Pointage, type VueSources } from "../commun/types.ts";
import { DUREES } from "../commun/performance.ts";
import { demarrer } from "../../tests/outils.ts";
import type { Ordre } from "./gestes.ts";
import { semer } from "./semer.ts";

const sortie = process.argv[2] ?? "demo";
rmSync(`${sortie}/donnees`, { recursive: true, force: true });
mkdirSync(`${sortie}/donnees`, { recursive: true });

const banc = await demarrer({ variables: { TACHES_PAR_MOTEUR: "10" } });
const { admin, clients } = await semer(banc);
// Le journal du semis est monotone : on n'en garde qu'une ligne de chaque sorte, étalées sur la semaine.
const { results } = await banc.db.prepare("SELECT MAX(id) AS id FROM journal GROUP BY action, cible ORDER BY 1 DESC LIMIT 40").all<{ id: number }>();
await banc.db.prepare("DELETE FROM journal WHERE id NOT IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(results.map((r) => r.id))).run();

const lire = async <T>(chemin: string): Promise<T> => {
  const { statut, corps } = await admin.lire(chemin);
  if (statut !== 200) throw new Error(`${chemin} : ${statut} ${JSON.stringify(corps)}`);
  return corps as T;
};
const fichiers = new Map<string, Record<string, unknown>>();
const ranger = (fichier: string, chemin: string, donnees: unknown): void => {
  if (!fichiers.has(fichier)) fichiers.set(fichier, {});
  fichiers.get(fichier)![chemin] = donnees;
};

/**
 * Qui est nommé avant qui, réponse par réponse. La démonstration en tire les rangs exacts quand on y écarte
 * ou qu'on y suit une marque, sans serveur pour refaire le calcul.
 */
async function lireOrdre(clientId: string, p: Pointage, periode: string, moteur: string, theme: string | null): Promise<Ordre> {
  const VUS = `SELECT p.id AS r, json_extract(m.value, '$.m') AS marque, json_extract(m.value, '$.p') AS position FROM choisies p, json_each(p.mentions) m
    UNION ALL SELECT p.id, g.id, json_extract(v.value, '$.p') FROM choisies p, json_each(p.geo) v CROSS JOIN concurrents_geo g ON g.client_id = ?1 AND g.cle = json_extract(v.value, '$.k')`;
  const plage = lirePlage(periode as Pointage["periode"]);
  const { results } = await banc.db.prepare(
    `WITH choisies AS MATERIALIZED (SELECT id, mentions, geo FROM reponses WHERE client_id = ?1 AND origine = 'api' AND (?2 = 'tous' OR instr(',' || ?2 || ',', ',' || moteur || ',') > 0)
       AND (?6 IS NULL OR question_id IN (SELECT id FROM questions WHERE client_id = ?1 AND COALESCE(theme, '') = ?6))
       AND CASE WHEN ?3 = 'dernier' THEN releve_id = ?4 WHEN ?7 = 1 THEN releve_id IN (SELECT id FROM releves WHERE client_id = ?1 AND cree_le BETWEEN (SELECT cree_le FROM releves WHERE id = ?8) AND (SELECT cree_le FROM releves WHERE id = ?9)) ELSE cree_le >= ?5 END), vus AS MATERIALIZED (${VUS})
     SELECT a.marque AS apres, b.marque AS avant, COUNT(*) AS n FROM vus a JOIN vus b ON a.r = b.r AND b.position <= a.position GROUP BY 1, 2`,
  ).bind(clientId, moteur, periode, p.releve?.id ?? "", periode === "dernier" || plage ? 0 : Date.now() - Number(periode) * 86_400_000, theme, plage ? 1 : 0, plage?.[0] ?? "", plage?.[1] ?? "").all<{ apres: string; avant: string; n: number }>();
  const ordre: Ordre = {};
  // Une marque face à elle-même donne le nombre de réponses qui la nomment.
  for (const { apres, avant, n } of results) (ordre[apres] ??= {})[avant] = n;
  return ordre;
}

const noms = new Map<string, string>();
ranger("general", "/api/clients", await lire<LigneClient[]>("/api/clients"));
for (const chemin of ["/api/moi", "/api/prise-en-main", "/api/depenses", "/api/equipe", "/api/reglages", "/api/compte", "/api/google", "/api/google/proprietes"]) ranger("general", chemin, await lire(chemin));
ranger("general", "/api/journal", await lire("/api/journal?avant=0"));
const sansAccent = (texte: string): string => texte.normalize("NFD").replace(/[^A-Za-z ]/g, "").toLowerCase();

for (const [nom, id] of Object.entries(clients)) {
  // "Menuiserie Tessandrel" devient "tessandrel", "Vélomère Pro" devient "velomerepro".
  const court = nom.endsWith(" Pro") ? sansAccent(nom).replace(" ", "") : sansAccent(nom.split(" ").at(-1)!);
  const base = `/api/clients/${id}`;
  const fiche = await lire<FicheClient>(base);
  // Un projet créé avec son premier site n'a pas d'autre nom à lui donner.
  if (!noms.has(fiche.projet.id)) noms.set(fiche.projet.id, `projet-${court}`);
  noms.set(id, court);
  fiche.questions.forEach((q, i) => noms.set(q.id, `q${i + 1}`));
  fiche.marques.forEach((m, i) => noms.set(m.id, `m${i + 1}-${court}`));
  for (const chemin of ["/terrain", "/trophees", "/missions", "/plan", "/reperes", "/affirmations"]) ranger(`${court}-jeu`, `${base}${chemin}`, await lire(`${base}${chemin}`));
  for (const chemin of ["", "/avancement", "/partages", "/acces"]) ranger(`${court}-fiche`, `${base}${chemin}`, await lire(`${base}${chemin}`));
  for (const jours of DUREES) ranger(`${court}-performance`, `${base}/performance?jours=${jours}`, await lire(`${base}/performance?jours=${jours}`));
  const themes = [null, ...new Set(fiche.questions.map((q) => q.theme ?? ""))];
  const releves = await lire<DateReleve[]>(`${base}/releves`);
  releves.forEach((r, i) => noms.set(r.id, `r${releves.length - i}-${court}`));
  ranger(`${court}-fiche`, `${base}/releves`, releves);
  const enregistrer = async (periode: string, moteur: string, theme: string | null): Promise<void> => {
    const filtres = `periode=${periode}&moteur=${moteur}${theme === null ? "" : `&theme=${encodeURIComponent(theme)}`}`;
    const cle = (vue: string): string => decodeURIComponent(`${base}/${vue}?${filtres}`);
    const p = await lire<Pointage>(`${base}/pointage?${filtres}`);
    for (const m of [...p.geo!.marques.filter((x) => !x.suivie), ...p.geo!.ecartes]) if (!noms.has(m.id)) noms.set(m.id, `g${noms.size}-${court}`);
    ranger(`${court}-pointage`, cle("pointage"), p);
    ranger(`${court}-ordre`, cle("ordre"), await lireOrdre(id, p, periode, moteur, theme));
    const s = await lire<VueSources>(`${base}/sources?${filtres}`);
    ranger(`${court}-sources`, cle("sources"), s);
    if (moteur === "tous" && theme === null) for (const { domaine } of s.sources) ranger(`${court}-sources`, `${cle("pages")}&domaine=${domaine}`, await lire(`${base}/pages?${filtres}&domaine=${domaine}`));
    for (const vue of ["recherches", "verbatims", "ecart", "sentiment"]) ranger(`${court}-${vue}`, cle(vue), await lire(`${base}/${vue}?${filtres}`));
  };
  const periodes = ["dernier", "30", "90", "365"];
  for (const theme of themes) for (const periode of periodes) for (const moteur of ["tous", "chatgpt", "gemini", "claude"]) await enregistrer(periode, moteur, theme);
  // Deux fournisseurs à la fois, puis chaque relevé seul et du plus ancien au dernier : sans croiser les autres filtres, le fichier doublerait.
  for (const periode of periodes) for (const moteur of ["chatgpt,gemini", "chatgpt,claude", "gemini,claude"]) await enregistrer(periode, moteur, null);
  const seuls = releves.map((r) => `${r.id}~${r.id}`);
  for (const plage of new Set([...seuls, ...releves.map((r) => `${r.id}~${releves[0]!.id}`)])) await enregistrer(plage, "tous", null);
  for (const periode of ["dernier", seuls[0]!]) {
    for (const autre of seuls) {
      for (const vue of ["pointage", "sources"]) {
        const chemin = `${base}/${vue}?periode=${periode}&moteur=tous&comparer=${autre}`;
        ranger(`${court}-${vue}`, chemin, await lire(chemin));
      }
    }
  }
  for (const q of fiche.questions) {
    const d = await lire<DetailQuestion>(`${base}/questions/${q.id}`);
    ranger(`${court}-questions`, `${base}/questions/${q.id}`, d);
    for (const { releveId } of d.historique.slice(0, 4)) ranger(`${court}-questions`, `${base}/questions/${q.id}?releve=${releveId}`, await lire(`${base}/questions/${q.id}?releve=${releveId}`));
  }
}

let total = 0;
for (const [nom, contenu] of fichiers) {
  // Neuf semaines de données : trois et douze mois donnent souvent la même vue. La seconde renvoie à la première.
  const vues = new Map<string, string>();
  let texte = JSON.stringify(Object.fromEntries(Object.entries(contenu).map(([cle, vue]) => {
    const ecrite = JSON.stringify(vue);
    const deja = vues.get(ecrite);
    if (deja) return [cle, { voir: deja }];
    vues.set(ecrite, cle);
    return [cle, vue];
  })));
  for (const [long, court] of noms) texte = texte.replaceAll(long, court);
  writeFileSync(`${sortie}/donnees/${nom}.json`, texte);
  total += texte.length;
  console.log(`${nom}.json`, Math.round(texte.length / 1024), "Ko");
}
console.log("Total", Math.round(total / 1024), "Ko");
await banc.fermer();
process.exit(0);
