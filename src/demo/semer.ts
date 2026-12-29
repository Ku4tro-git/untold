// Remplit une base locale avec neuf semaines de relevés fictifs, en passant par la vraie application.

import { MOTEURS, profilDe, reglageParDefaut, type MoteurId } from "../commun/moteurs.ts";
import { auDessus, juger } from "../commun/mesure.ts";
import type { DetailQuestion, MesureMission, VueMissions, VuePlan, VueTerrain } from "../commun/types.ts";
import { CONSIGNE, familleDe } from "../commun/familles.ts";
import { CleLogicielle, reponseGemini, trois, Visiteur, type Appel, type Banc, type FauxMoteur } from "../../tests/outils.ts";
import { CONSIGNE_AFFIRMATIONS } from "../commun/affirmations.ts";
import { CONSIGNE_TON } from "../commun/sentiment.ts";
import { googleFictif, PROPRIETES } from "./google.ts";
import { CLIENTS, hasard, lireHumeur, repondre } from "./scenario.ts";

const JOUR = 86_400_000;
export const SEMAINES = 9;

/** Fichiers lus sur les sites des clients : robots.txt, quand le scénario en donne un, et quelques pages qui se renvoient l'une à l'autre. */
function servirSite({ hote, chemin }: Appel): { statut: number; texte: string; entetes: Record<string, string> } {
  const robots = CLIENTS.find((c) => hote === c.domaine || hote === `www.${c.domaine}`)?.robots;
  const pages = CLIENTS.find((c) => hote === c.domaine || hote === `www.${c.domaine}`)?.pages;
  if (pages?.[chemin]) {
    const liens = Object.keys(pages).map((p) => `<a href="${p}">Voir</a>`).join("");
    return { statut: 200, texte: `<!doctype html><html lang="fr"><body>${liens}${pages[chemin].map((p) => `<p>${p}</p>`).join("")}</body></html>`, entetes: { "content-type": "text/html" } };
  }
  return chemin === "/robots.txt" && robots ? { statut: 200, texte: robots, entetes: { "content-type": "text/plain" } } : { statut: 404, texte: "Introuvable", entetes: { "content-type": "text/plain" } };
}

const questionDe = ({ hote, corps }: Appel): { moteur: MoteurId; question: string } => {
  if (hote === "api.openai.com") return { moteur: "chatgpt", question: String(corps.input) };
  if (hote === "api.anthropic.com") return { moteur: "claude", question: String((corps.messages as Array<{ content: string }>)[0]!.content) };
  return { moteur: "gemini", question: String((corps.contents as Array<{ parts: Array<{ text: string }> }>)[0]!.parts[0]!.text) };
};

type Citee = { url: string; title: string };

/** Le site d'une marque se cite sur la ligne qui la nomme, un site tiers sur les premières lignes qui nomment quelqu'un. */
function placer(lignes: string[], citees: Citee[]): Citee[][] {
  const places: Citee[][] = lignes.map(() => []);
  const nommantes = lignes.flatMap((l, i) => (l.includes("**") ? [i] : []));
  const defaut = lignes.findLastIndex((l) => l.trim() !== "");
  let tour = 0;
  for (const citee of citees) {
    const propre = lignes.findIndex((l) => l.includes(`**${citee.title.split(",")[0]}**`));
    places[propre >= 0 ? propre : (nommantes[tour++ % Math.max(1, nommantes.length)] ?? defaut)]!.push(citee);
  }
  return places;
}

/** Répond comme chacun des trois fournisseurs, avec le contenu du scénario. */
export function moteursFictifs(avancee: () => number): FauxMoteur {
  const tirages = new Map<string, number>();
  return (appel) => {
    if (appel.hote.endsWith(".example")) return servirSite(appel);
    if (appel.hote.endsWith("googleapis.com") && appel.hote !== "generativelanguage.googleapis.com") return googleFictif(appel);
    const { moteur, question } = questionDe(appel);
    if (question.startsWith(CONSIGNE)) {
      return trois([...question.matchAll(/^(\d+)\. (.+)$/gm)].map(([, n, texte]) => `${n}: ${familleDe(texte!)}`).join("\n"))(appel);
    }
    if (question.startsWith(CONSIGNE_TON)) {
      const reponses = question.split(/^Réponse \d+$/m).slice(1).map((r) => [...r.matchAll(/^\d+\. (.+)$/gm)].map(([, p]) => p!));
      return trois(JSON.stringify({ lectures: reponses.map((phrases, i) => ({ reponse: i + 1, ...lireHumeur(phrases) })) }))(appel);
    }
    if (question.startsWith(CONSIGNE_AFFIRMATIONS)) {
      const [phrases, passages] = question.split("Phrases des assistants")[1]!.split("Passages du site").map((l) => [...l.matchAll(/^\d+\. (.+)$/gm)].map(([, p]) => p!)) as [string[], string[]];
      const contradictions = CLIENTS.flatMap((c) => c.erreurs).flatMap(([dit, ecrit]) => {
        const passage = passages.findIndex((p) => p.includes(ecrit)) + 1;
        return passage === 0 ? [] : phrases.flatMap((p, i) => (p.includes(dit) ? [{ phrase: i + 1, passage }] : []));
      });
      return trois(JSON.stringify({ contradictions }))(appel);
    }
    const cle = `${question}|${moteur}|${avancee().toFixed(3)}`;
    const tirage = tirages.get(cle) ?? 0;
    tirages.set(cle, tirage + 1);
    const { texte, citees, consultees, recherches } = repondre(question, moteur, avancee(), tirage);
    const des = hasard(`${cle}|${tirage}|jetons`);
    const jetons = { lus: 6000 + Math.round(des() * 9000), ecrits: 380 + Math.round(des() * 500) };
    if (moteur === "gemini") return { json: reponseGemini(texte) };
    const lignes = texte.split("\n");
    const places = placer(lignes, citees);
    if (moteur === "chatgpt") {
      const annotations: unknown[] = [];
      let complet = "";
      lignes.forEach((ligne, i) => {
        complet += `${i > 0 ? "\n" : ""}${ligne}`;
        for (const { url, title } of places[i]!) {
          const passage = `([${new URL(url).hostname.replace(/^www\./, "")}](${url}?utm_source=openai))`;
          const depart = [...complet].length + 1;
          complet += ` ${passage}`;
          annotations.push({ type: "url_citation", start_index: depart, end_index: depart + passage.length, url: `${url}?utm_source=openai`, title });
        }
      });
      return { json: {
        status: "completed", model: "chat-latest",
        output: [
          ...recherches.map((q) => ({ type: "web_search_call", status: "completed", action: { type: "search", queries: [q], sources: [...citees, ...consultees].map(({ url }) => ({ type: "url", url })) } })),
          { type: "message", role: "assistant", content: [{ type: "output_text", text: complet, annotations }] },
        ],
        usage: { input_tokens: jetons.lus, output_tokens: jetons.ecrits },
      } };
    }
    return { json: {
      stop_reason: "end_turn", model: "claude-sonnet-5-6",
      content: [
        { type: "text", text: "Je regarde ce que disent les sources récentes." },
        ...recherches.map((q) => ({ type: "server_tool_use", name: "web_search", input: { query: q } })),
        { type: "web_search_tool_result", content: [...citees, ...consultees].map(({ url, title }) => ({ type: "web_search_result", url, title, encrypted_content: "x" })) },
        ...lignes.map((ligne, i) => ({
          type: "text", text: i < lignes.length - 1 ? `${ligne}\n` : ligne,
          ...(places[i]!.length > 0 && { citations: places[i]!.map(({ url, title }) => ({ type: "web_search_result_location", url, title })) }),
        })),
      ],
      usage: { input_tokens: jetons.lus + 3000, output_tokens: jetons.ecrits, server_tool_use: { web_search_requests: recherches.length } },
    } };
  };
}

/** Passe le temps qu'il faut pour relire les réponses, trier les noms qu'elles contiennent et arbitrer le terrain. */
export async function laisserTrier(banc: Banc): Promise<void> {
  const attente = async (): Promise<number> => (await banc.db.prepare("SELECT COUNT(*) AS n FROM clients WHERE a_relire = 1 OR a_trier = 1 OR a_arbitrer = 1").first<{ n: number }>())!.n;
  for (let i = 0; i < 200 && (await attente()) > 0; i++) await banc.passer();
}

/**
 * Des missions prises il y a quelques semaines, que les relevés suivants ont mesurées : une gagnée si l'histoire en donne une,
 * une qui attend sa confirmation, une sans effet. Seules les dates sont reculées, la mesure est celle du serveur.
 */
async function semerMissions(banc: Banc, admin: Visiteur, id: string, tardives: ReadonlyArray<"gagnee" | "a_confirmer" | "sans_effet">): Promise<void> {
  const lireTerrain = async (): Promise<VueTerrain> => (await admin.lire(`/api/clients/${id}/terrain`)).corps as VueTerrain;
  const t = await lireTerrain();
  // Les mesures de chaque question à chaque manche, telles que le serveur les prendrait.
  const mesures = new Map<string, MesureMission[]>();
  for (const q of t.questions) {
    const { historique } = (await admin.lire(`/api/clients/${id}/questions/${q.id}`)).corps as DetailQuestion;
    mesures.set(q.id, t.manches.map(({ releve, date }) => {
      const cases = Object.entries(historique.find((h) => h.releveId === releve)?.cases ?? {});
      return {
        date, releve, traits: "", cases: null, temoin: null, k: cases.reduce((s, [, c]) => s + c.nomme, 0), n: cases.reduce((s, [, c]) => s + c.n, 0),
        moteurs: Object.fromEntries(cases.map(([moteur, c]) => [moteur, [c.nomme, c.n]])),
      };
    }));
  }
  const prises = new Set<string>();
  for (const [rang, voulue] of tardives.entries()) {
    const fin = t.manches.length - 1;
    // La manche de départ et la question où la suite de l'histoire raconte ce que l'on cherche.
    const depart = { gagnee: [fin - 3, fin - 4, fin - 5], a_confirmer: [fin - 1, fin - 2], sans_effet: [fin - 4] }[voulue];
    const convient = (q: string, d: number): boolean => {
      const [depart, ...suite] = mesures.get(q)!.slice(d);
      const { statut } = juger(depart!, suite);
      return voulue === "a_confirmer" ? statut === "a_verifier" && auDessus(depart!, suite.at(-1)!) : statut === voulue;
    };
    // De toutes celles qui conviennent, celle dont l'écart se voit d'un coup d'œil.
    const gain = (q: string, d: number): number => mesures.get(q)!.at(-1)!.k - mesures.get(q)![d]!.k;
    const possibles = depart.flatMap((d) => t.questions.filter((q) => !prises.has(q.id) && convient(q.id, d)).map((q) => ({ d, q })));
    const trouvee = voulue === "sans_effet" ? possibles[0] : possibles.sort((a, b) => gain(b.q.id, b.d) - gain(a.q.id, a.d))[0];
    if (!trouvee) continue;
    const { d, q } = trouvee;
    prises.add(q.id);
    const pris = t.manches[d]!.date + JOUR;
    const vide: MesureMission = { date: t.manches[d]!.date, releve: t.manches[d]!.releve, k: 0, n: 0, traits: "", moteurs: {}, cases: null, temoin: null };
    // `lecture` à zéro fait relire le départ à cette manche, comme après une correction de la fiche.
    await banc.db.prepare(
      `INSERT INTO missions (id, client_id, genre, titre, note, question_id, statut, par, cree_le, fait_le, depart, lecture)
       VALUES (?1, ?2, 'question', ?3, ?4, ?5, 'a_verifier', ?6, ?7, ?8, ?9, 0)`,
    ).bind(`mission-${id}-${rang}`, id, q.texte, NOTES[rang % NOTES.length]!, q.id, rang % 2 === 0 ? "Camille" : "Noé", pris, pris + 2 * JOUR, JSON.stringify(vide)).run();
  }
  await banc.db.prepare("UPDATE clients SET a_arbitrer = 1, version_donnees = version_donnees + 1 WHERE id = ?1").bind(id).run();
  await laisserTrier(banc);
}
/** Lit le ton de toutes les réponses gardées, puis compare leurs affirmations aux sites. Le banc laisse d'ordinaire cette lecture en pause. */
async function lireTons(banc: Banc): Promise<void> {
  const pause = await banc.db.prepare("SELECT valeur FROM reglages WHERE cle = 'sentiment_pause'").first<{ valeur: string }>();
  await banc.db.prepare("DELETE FROM reglages WHERE cle = 'sentiment_pause'").run();
  const reste = async (): Promise<number> => (await banc.db.prepare(
    `SELECT (SELECT COUNT(*) FROM reponses WHERE nomme = 1 AND ton IS NULL AND ton_essais < 2 AND origine = 'api' AND texte IS NOT NULL)
       + (SELECT COUNT(*) FROM affirmations WHERE verdict IS NULL AND essais < 2) AS n`).first<{ n: number }>())!.n;
  for (let i = 0; i < 400 && (await reste()) > 0; i++) await banc.passer();
  if (pause) await banc.db.prepare("INSERT INTO reglages (cle, valeur) VALUES ('sentiment_pause', ?1) ON CONFLICT (cle) DO UPDATE SET valeur = ?1").bind(pause.valeur).run();
  await banc.db.prepare("UPDATE clients SET version_donnees = version_donnees + 1").run();
}

/** Un plan déjà entamé : une action réglée il y a cinq semaines, deux en cours, dont une en retard. */
async function semerPlan(banc: Banc, admin: Visiteur, id: string): Promise<void> {
  const v = (await admin.lire(`/api/clients/${id}/plan`)).corps as VuePlan;
  const noe = v.equipe.find((p) => p.nom === "Noé")!;
  const camille = v.equipe.find((p) => p.nom === "Camille")!;
  const [premiere, , troisieme] = v.lignes;
  if (premiere) await admin.envoyer("PATCH", `/api/clients/${id}/plan`, { cle: premiere.cle, statut: "en_cours", responsable: noe.id, echeance: Date.now() + 6 * JOUR, etapes: [0, 1], note: "Le client confirme quatre à cinq semaines. Reste à trouver d'où vient l'ancien délai" });
  if (troisieme) await admin.envoyer("PATCH", `/api/clients/${id}/plan`, { cle: troisieme.cle, statut: "en_cours", responsable: camille.id, echeance: Date.now() - 3 * JOUR, etapes: [0], note: null });
  const le = Date.now() - 36 * JOUR;
  await banc.db.batch([
    banc.db.prepare("INSERT INTO plan_actions (client_id, cle, statut, responsable_id, echeance, etapes, note, par, le) VALUES (?1, 'plan:site', 'faite', ?2, NULL, '[0,1,2]', NULL, 'Noé', ?3)").bind(id, noe.id, le),
    banc.db.prepare("INSERT INTO plan_faites (client_id, cle, le, par) VALUES (?1, 'plan:site', ?2, 'Noé')").bind(id, le),
  ]);
}

const NOTES = ["Page réécrite avec les prix, les délais et la zone d'intervention", "Fiche complétée sur deux annuaires, et demande d'avis envoyée", "Nouvelle page qui répond à la question en trois paragraphes"];

/** L'accord donné chez Google, comme le ferait un administrateur, puis les propriétés de chaque site. Sans secrets Google, l'onglet reste à relier. */
export async function relierGoogle(admin: Visiteur, clients: Record<string, string>): Promise<void> {
  const accord = await admin.poster("/api/google/accord");
  if (accord.statut !== 200) return;
  await admin.poster("/api/google/retour", { code: "code-fictif", etat: new URL(accord.corps.adresse as string).searchParams.get("state") });
  for (const { client, gsc, ga4 } of PROPRIETES) await admin.poster(`/api/clients/${clients[client.nom]}/google`, { gsc, ga4 });
}

export async function semer(banc: Banc): Promise<{ admin: Visiteur; clients: Record<string, string> }> {
  const admin = new Visiteur(banc);
  await admin.installer(undefined, "Camille", "camille@lisiere.example");
  await admin.ajouterCle(new CleLogicielle(banc.page), "iPhone");
  await banc.db.prepare("UPDATE sessions SET appareil = 'Mac, Safari'").run();
  await admin.envoyer("PATCH", "/api/reglages", { agence: "Agence Lisière", plafond: 100_000 });
  let avancee = 0;
  banc.repondreAvec(moteursFictifs(() => avancee));
  const clients: Record<string, string> = {};
  const projets = new Map<string, string>();
  for (const c of CLIENTS) {
    const { id } = (await admin.poster("/api/clients", {
      nom: c.nom, projetId: projets.get(c.projet ?? "") ?? null, domaines: [c.domaine], ville: c.ville, concurrents: [], questions: [c.questions[0]![0]],
    })).corps as { id: string };
    clients[c.nom] = id;
    if (c.projet) projets.set(c.projet, ((await admin.lire(`/api/clients/${id}`)).corps as { projet: { id: string } }).projet.id);
    await admin.poster(`/api/clients/${id}/acces`, { domaine: c.domaine });
    const suivies = [...c.concurrents.map(({ nom, domaine }) => ({ nom, domaines: [domaine] })), ...(c.adoptees ?? []).map((nom) => ({ nom, domaines: [] }))];
    for (const marque of suivies) await admin.poster(`/api/clients/${id}/marques`, { ...marque, variantes: [], casse: false });
    for (const [texte, theme] of c.questions) await admin.poster(`/api/clients/${id}/questions`, { textes: [texte], theme });
    const { questions } = (await admin.lire(`/api/clients/${id}`)).corps as { questions: Array<{ id: string }> };
    const premiere = questions.at(-1)!;
    // Trois réponses par question : le scénario montre aussi ce que l'on voit en augmentant ce réglage.
    await admin.envoyer("PATCH", `/api/clients/${id}`, { repetitions: 3 });
    await admin.envoyer("PATCH", `/api/clients/${id}/questions/${premiere.id}`, { theme: c.questions[0]![1] });
  }

  // Chaque relevé se fait maintenant, puis recule de sept jours avec tous les précédents.
  for (let semaine = 0; semaine < SEMAINES; semaine++) {
    avancee = semaine / (SEMAINES - 1);
    if (semaine > 0) {
      await banc.db.batch([
        banc.db.prepare("UPDATE releves SET cree_le = cree_le - ?1, termine_le = termine_le - ?1").bind(7 * JOUR),
        banc.db.prepare("UPDATE reponses SET cree_le = cree_le - ?1").bind(7 * JOUR),
      ]);
    }
    for (const id of Object.values(clients)) await admin.poster(`/api/clients/${id}/releves`);
    for (let i = 0; i < 40; i++) {
      await banc.passer();
      const { n } = (await banc.db.prepare("SELECT COUNT(*) AS n FROM taches").first<{ n: number }>())!;
      if (n === 0) break;
    }
  }
  await laisserTrier(banc);
  // Le dernier relevé date de lundi matin, les autres des lundis précédents.
  const { m } = (await banc.db.prepare("SELECT MAX(cree_le) AS m FROM releves").first<{ m: number }>())!;
  const lundi = new Date(m);
  lundi.setUTCDate(lundi.getUTCDate() - ((lundi.getUTCDay() + 6) % 7));
  lundi.setUTCHours(4, 2, 0, 0);
  await banc.db.batch([
    banc.db.prepare("UPDATE releves SET cree_le = cree_le - ?1, termine_le = termine_le - ?1, origine = 'planifie'").bind(m - lundi.getTime()),
    banc.db.prepare("UPDATE reponses SET cree_le = cree_le - ?1").bind(m - lundi.getTime()),
    banc.db.prepare("UPDATE clients SET version_donnees = version_donnees + 1"),
    banc.db.prepare("DELETE FROM vues"),
    // Les neuf relevés ont été comptés sur le mois en cours : on les répartit comme ils l'auraient été.
    banc.db.prepare("DELETE FROM depenses"),
    banc.db.prepare(
      `INSERT INTO depenses (mois, client_id, moteur, profil, appels, recherches, cout_micro, cout_max_micro)
       SELECT strftime('%Y-%m', cree_le / 1000, 'unixepoch'), client_id, moteur, json_extract(?1, '$.' || moteur), COUNT(*),
         SUM(json_array_length(requetes)), SUM(cout_micro), MAX(cout_micro) FROM reponses GROUP BY 1, 2, 3`,
    ).bind(JSON.stringify(Object.fromEntries(MOTEURS.map((m) => [m, profilDe(reglageParDefaut(m))])))),
  ]);

  // Le terrain se rejoue avec ces dates. Les trophées aussi, pour qu'ils portent celles des relevés.
  await banc.db.batch([
    banc.db.prepare("DELETE FROM trophees"), banc.db.prepare("DELETE FROM manches"),
    banc.db.prepare("UPDATE clients SET a_arbitrer = 1, version_donnees = version_donnees + 1"),
  ]);
  await laisserTrier(banc);

  // Quelques réponses recopiées depuis l'application, pour montrer l'écart avec l'API.
  const tessandrel = clients["Menuiserie Tessandrel"]!;
  const { questions } = (await admin.lire(`/api/clients/${tessandrel}`)).corps as { questions: Array<{ id: string; texte: string }> };
  for (const [i, q] of questions.slice(0, 4).entries()) {
    let tirage = 90;
    while (repondre(q.texte, "chatgpt", 0.55, tirage).texte.includes("Menuiserie Tessandrel") !== (i % 2 === 0) && tirage < 140) tirage++;
    const { texte, citees } = repondre(q.texte, "chatgpt", 0.55, tirage);
    await admin.poster(`/api/clients/${tessandrel}/questions/${q.id}/observations`, { moteur: "chatgpt", texte, adresses: citees.map((s) => s.url) });
  }
  await laisserTrier(banc);
  await lireTons(banc);
  await admin.envoyer("PATCH", "/api/reglages", { plafond: 90 });
  for (const [nom, role, clientId, email] of [["Noé", "membre", null, "noe@lisiere.example"], ["Hélène Tessandrel", "client", tessandrel, "helene@tessandrel.example"]] as const) {
    await new Visiteur(banc).rejoindre(await admin.inviter(nom, role, clientId), undefined, email);
  }
  await semerMissions(banc, admin, tessandrel, ["gagnee", "a_confirmer"]);
  await semerMissions(banc, admin, clients["Cabinet Lormeval"]!, ["sans_effet", "a_confirmer"]);
  const { pistes } = (await admin.lire(`/api/clients/${tessandrel}/missions`)).corps as VueMissions;
  const site = pistes.find((p) => p.genre === "site");
  if (site) await admin.poster(`/api/clients/${tessandrel}/missions`, { genre: "site", titre: `Être présent sur ${site.domaine}`, note: null, domaine: site.domaine });
  const { manches } = (await admin.lire(`/api/clients/${tessandrel}/terrain`)).corps as VueTerrain;
  await admin.poster(`/api/clients/${tessandrel}/objectif`, { cible: Math.min(manches.at(-1)!.cases, manches.at(-1)!.tenues + 4), echeance: Date.now() + 80 * JOUR });
  await banc.db.prepare("UPDATE objectifs SET depart = ?1, cree_le = ?2").bind(manches[4]!.tenues, manches[4]!.date + JOUR).run();
  await semerPlan(banc, admin, tessandrel);
  await admin.inviter("Sami", "membre");
  await admin.poster(`/api/clients/${tessandrel}/partages`, { jours: 30 });
  await relierGoogle(admin, clients);
  return { admin, clients };
}
