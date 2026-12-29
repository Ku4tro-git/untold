// Le terrain d'un site, ses trophées, ses missions et son objectif, et les premiers pas d'une installation neuve.

import { GENRES_MISSION, MISSION, type StatutMission } from "../../commun/jeu.ts";
import { MOTEURS } from "../../commun/moteurs.ts";
import { STATUTS_ACTION, type Manche, type Objectif, type Piste, type PriseEnMain, type RepereAction, type VueMissions, type VuePlan, type VueTerrain, type VueTrophees } from "../../commun/types.ts";
import { versMarque, type LigneMarque } from "../analyse.ts";
import { DERNIERE_MANCHE, versControle, versDerniere } from "../manches.ts";
import { calculerPistes, cleCible, COLONNES_MISSION, mesurerDepart, OUVERTE, versMission, type Cible, type LigneMission } from "../missions.ts";
import { cleDe } from "../moteurs/index.ts";
import { calculerPlan, lirePlan, type Plan } from "../plan.ts";
import { introuvable, Refus } from "../refus.ts";
import { AGENCE, route, TOUS, type Contexte, type Route } from "../routeur.ts";
import { identifiant } from "../securite/jetons.ts";
import type { Session } from "../securite/sessions.ts";
import { compterProgres, TROPHEES, versTrophee, type LigneTrophee } from "../trophees.ts";
import { choix, entier, jeton, liste, nullable, objet, texte, texteLong } from "../valider.ts";
import { QUESTIONS, vueGardee, type Client, type LigneQuestion } from "../vues.ts";

const JOUR = 86_400_000;

type Site = Client & { prochain_releve: number | null; fuseau: string; version_marques: number; a_arbitrer: number; jeu_client: number };
async function lireSite({ db, param }: Contexte): Promise<Site> {
  const site = await db.prepare("SELECT id, nom, prochain_releve, fuseau, version_marques, a_arbitrer, jeu_client FROM clients WHERE id = ?1").bind(param("clientId")).first<Site>();
  if (!site) throw introuvable();
  return site;
}
/** Quand l'agence garde le jeu pour elle, un compte client reçoit la même réponse que si ces pages n'existaient pas. */
async function lireSiteMontre(c: Contexte<unknown, Session>): Promise<{ site: Site; interne: boolean }> {
  const site = await lireSite(c);
  const interne = c.session.role !== "client";
  if (!interne && site.jeu_client === 0) throw introuvable();
  return { site, interne };
}

/** Les pistes viennent de la dernière manche et se gardent jusqu'à la suivante. Prendre une mission ne les fait pas recalculer. */
const lirePistes = async ({ db, maintenant }: Contexte, id: string): Promise<Piste[]> => JSON.parse(await vueGardee(db, id, "pistes", maintenant, () => calculerPistes(db, id))) as Piste[];
const chargerPlan = async (c: Contexte, { id, nom }: Site): Promise<Plan> =>
  JSON.parse(await vueGardee(c.db, id, "plan", c.maintenant, async () => calculerPlan(c.db, { id, nom }, await lirePistes(c, id), c.maintenant))) as Plan;

type LigneObjectif = { cible: number; echeance: number; depart: number; cree_le: number; atteint_le: number | null };
const versObjectif = (l: LigneObjectif | undefined): Objectif | null => (l ? { cible: l.cible, echeance: l.echeance, depart: l.depart, cree: l.cree_le, atteint: l.atteint_le } : null);

const NOTE = nullable(texteLong(1, 500));
const PRISE = objet({
  genre: { nom: "Genre", lire: choix(GENRES_MISSION) },
  titre: { nom: "Titre", lire: texte(3, 140) },
  note: { nom: "Note", lire: NOTE, facultatif: true },
  questionId: { nom: "Question", lire: nullable(jeton(1, 64)), facultatif: true },
  domaine: { nom: "Site", lire: nullable(texte(3, 253)), facultatif: true },
  url: { nom: "Page", lire: nullable(texte(8, 600)), facultatif: true },
  moteur: { nom: "Moteur", lire: nullable(choix(MOTEURS)), facultatif: true },
});
const GESTE = objet({ action: { nom: "Action", lire: choix(["faite", "reprendre", "abandonner"]) }, note: { nom: "Note", lire: NOTE, facultatif: true } });
const VISEE = objet({ cible: { nom: "Cases à tenir", lire: entier(1, 10_000) }, echeance: { nom: "Échéance", lire: entier(0, Number.MAX_SAFE_INTEGER) } });

/** La cible que chaque genre demande, et le nom qu'elle porte dans un message d'erreur. */
const CIBLES = { question: ["questionId", "Question"], site: ["domaine", "Site"], page: ["url", "Page"], acces: ["moteur", "Moteur"] } as const;

const OUVERTES = `(SELECT COUNT(*) FROM missions WHERE client_id = ?1 AND ${OUVERTE})`;
const tropOuvertes = (): Refus => new Refus(409, "limite", `${MISSION.ouvertes} missions ouvertes au maximum. Terminez ou abandonnez-en une d'abord.`);
/** L'index unique tranche entre deux personnes qui visent la même cible au même instant. */
async function sansDoublon<T>(ecriture: Promise<T>): Promise<T> {
  try {
    return await ecriture;
  } catch (erreur) {
    if (/UNIQUE/i.test(String(erreur))) throw new Refus(409, "deja_prise", "Une mission ouverte vise déjà cette cible.");
    throw erreur;
  }
}
/** Tant que des données attendent d'être arbitrées, la dernière manche peut avoir été lue avec d'anciennes marques : le départ sera relu. */
const lectureDe = (site: Site): number => (site.a_arbitrer === 1 ? 0 : site.version_marques);

/** D'où part chaque action, et où elle mène. */
const ACTIONS = {
  faite: { de: ["en_cours"], vers: "a_verifier" },
  reprendre: { de: ["a_verifier", "sans_effet", "abandonnee"], vers: "en_cours" },
  abandonner: { de: ["en_cours", "a_verifier"], vers: "abandonnee" },
} as const satisfies Record<string, { de: readonly StatutMission[]; vers: StatutMission }>;

export const routesJeu: Route[] = [
  route("GET", "/api/clients/:clientId/terrain", {
    acces: TOUS,
    async agir(c): Promise<VueTerrain> {
      const { site, interne } = await lireSiteMontre(c);
      const lier = (sql: string, ...plus: unknown[]): D1PreparedStatement => c.db.prepare(sql).bind(site.id, ...plus);
      const [manches, dernieres, marques, questions, objectifs, trophees, missions, attente] = await c.db.batch([
        lier("SELECT bilan FROM manches WHERE client_id = ?1 ORDER BY date"),
        lier(DERNIERE_MANCHE),
        lier("SELECT id, nom, est_client, couleur FROM marques WHERE client_id = ?1 ORDER BY est_client DESC, cree_le, id"),
        lier(QUESTIONS, null),
        lier("SELECT * FROM objectifs WHERE client_id = ?1"),
        lier(`${TROPHEES} AND t.releve_id = (SELECT releve_id FROM manches WHERE client_id = ?1 ORDER BY date DESC LIMIT 1) ORDER BY t.gagne_le, t.id`),
        lier(`SELECT id, question_id AS question, statut FROM missions WHERE client_id = ?1 AND genre = 'question' AND ${OUVERTE} ORDER BY cree_le, id`),
        lier("SELECT EXISTS (SELECT 1 FROM releves WHERE client_id = ?1 AND statut <> 'encours' AND recues > 0) AS fini"),
      ]);
      const suivies = marques!.results as Array<{ id: string; nom: string; est_client: number; couleur: VueTerrain["marques"][number]["couleur"] }>;
      const rangees = questions!.results as LigneQuestion[];
      // Une question ou un concurrent supprimés depuis la manche s'en vont tout de suite, sans attendre l'arbitrage.
      const rang = new Map(rangees.map((q, i) => [q.id, i]));
      const cases = (versDerniere(dernieres!.results[0])?.cases ?? []).filter((x) => rang.has(x.question))
        .map((x) => ({ ...x, rival: suivies.some((m) => m.id === x.rival?.id) ? x.rival : null, rivaux: x.rivaux.filter((r) => suivies.some((m) => m.id === r)) }))
        .sort((a, b) => rang.get(a.question)! - rang.get(b.question)! || MOTEURS.indexOf(a.moteur) - MOTEURS.indexOf(b.moteur));
      const presentes = new Set(cases.map((x) => x.question));
      return {
        client: { id: site.id, nom: site.nom }, prochain: site.prochain_releve,
        enAttente: site.a_arbitrer === 1 && (attente!.results[0] as { fini: number }).fini === 1,
        marques: suivies.map((m) => ({ id: m.id, nom: m.nom, estClient: m.est_client === 1, couleur: m.couleur })),
        questions: rangees.filter((q) => presentes.has(q.id)).map(({ id, texte: t, theme }) => ({ id, texte: t, theme })),
        cases, manches: (manches!.results as Array<{ bilan: string }>).map((m) => JSON.parse(m.bilan) as Manche),
        objectif: versObjectif(objectifs!.results[0] as LigneObjectif | undefined),
        trophees: (trophees!.results as LigneTrophee[]).map((t) => versTrophee(t, interne)),
        missions: interne ? (missions!.results as VueTerrain["missions"]) : [],
      };
    },
  }),

  route("GET", "/api/clients/:clientId/trophees", {
    acces: TOUS,
    async agir(c): Promise<VueTrophees> {
      const { site, interne } = await lireSiteMontre(c);
      const lier = (sql: string): D1PreparedStatement => c.db.prepare(sql).bind(site.id);
      const [trophees, dernieres, marques, questions, controles, missions] = await c.db.batch([
        lier(`${TROPHEES} ORDER BY t.gagne_le DESC, t.id`),
        lier(DERNIERE_MANCHE),
        lier("SELECT * FROM marques WHERE client_id = ?1 AND est_client = 1"),
        lier("SELECT id, theme FROM questions WHERE client_id = ?1"),
        lier("SELECT contenu FROM acces_robots WHERE client_id = ?1"),
        lier(`SELECT ${OUVERTES} AS ouvertes`),
      ]);
      const gagnes = trophees!.results as LigneTrophee[];
      const siennes = (marques!.results as LigneMarque[]).map(versMarque);
      return {
        client: { id: site.id, nom: site.nom }, marques: siennes, gagnes: gagnes.map((t) => versTrophee(t, interne)),
        progres: compterProgres({
          cases: versDerniere(dernieres!.results[0])?.cases ?? [], questions: questions!.results as Array<{ id: string; theme: string | null }>,
          controle: versControle((controles!.results[0] as { contenu: string } | undefined)?.contenu, siennes.flatMap((m) => m.domaines)),
          // Un thème se gagne une fois chacun : les autres restent à compter.
          gagnes: new Set(gagnes.map((t) => `${t.genre} ${t.genre === "theme" ? t.sujet : ""}`)),
          missionOuverte: interne && (missions!.results[0] as { ouvertes: number }).ouvertes > 0,
        }),
      };
    },
  }),

  // Missions : un outil de travail, réservé à l'agence

  route("GET", "/api/clients/:clientId/missions", {
    acces: AGENCE,
    async agir(c): Promise<VueMissions> {
      const site = await lireSite(c);
      const pistes = await lirePistes(c, site.id);
      const [missions, concurrents] = await c.db.batch([
        c.db.prepare(
          `SELECT ${COLONNES_MISSION}, q.texte AS question FROM missions m LEFT JOIN questions q ON q.id = m.question_id WHERE m.client_id = ?1
           ORDER BY ${OUVERTE} DESC, COALESCE(m.clos_le, m.cree_le) DESC, m.id LIMIT 60`).bind(site.id),
        c.db.prepare("SELECT COUNT(*) AS n FROM marques WHERE client_id = ?1 AND est_client = 0").bind(site.id),
      ]);
      const lues = missions!.results as Array<LigneMission & { question: string | null }>;
      const prises = new Set(lues.filter((m) => m.statut === "en_cours" || m.statut === "a_verifier").map(cleCible));
      return {
        client: { id: site.id, nom: site.nom }, prochain: site.prochain_releve, concurrents: (concurrents!.results[0] as { n: number }).n,
        missions: lues.map(versMission), pistes: pistes.filter((p) => !prises.has(p.cle)),
      };
    },
  }),
  route("POST", "/api/clients/:clientId/missions", {
    acces: AGENCE, corps: PRISE,
    async agir(c) {
      const { db, corps, session, maintenant } = c;
      for (const [genre, [champ, nom]] of Object.entries(CIBLES)) {
        const [donnee, attendue] = [(corps[champ] ?? null) !== null, genre === corps.genre];
        if (donnee !== attendue) throw new Refus(422, "saisie", `${nom} : ${attendue ? "champ à remplir" : "champ sans objet pour cette mission"}`);
      }
      const site = await lireSite(c);
      if (corps.questionId) {
        const question = await db.prepare("SELECT active FROM questions WHERE id = ?1 AND client_id = ?2").bind(corps.questionId, site.id).first<{ active: number }>();
        if (!question) throw introuvable();
        if (question.active === 0) throw new Refus(409, "plus_posee", "Cette question n'est plus posée : aucun relevé ne mesurerait la mission.");
      }
      const voulue: Cible = { genre: corps.genre, question_id: corps.questionId ?? null, domaine: corps.domaine ?? null, url: corps.url ?? null, moteur: corps.moteur ?? null };
      const mesuree = await mesurerDepart(db, site.id, voulue, true);
      if (!mesuree) throw introuvable();
      const { cible, depart } = mesuree;
      const id = identifiant();
      const { meta } = await sansDoublon(db.prepare(
        `INSERT INTO missions (id, client_id, genre, titre, note, question_id, domaine, url, moteur, par, cree_le, depart, lecture)
         SELECT ?2, ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13 WHERE ${OUVERTES} < ${MISSION.ouvertes}`,
      ).bind(site.id, id, cible.genre, corps.titre, corps.note ?? null, cible.question_id, cible.domaine, cible.url, cible.moteur, session.nom.split(" ")[0]!, maintenant, JSON.stringify(depart), lectureDe(site)).run());
      if (meta.changes !== 1) throw tropOuvertes();
      return { id };
    },
  }),
  route("PATCH", "/api/clients/:clientId/missions/:missionId", {
    acces: AGENCE, corps: GESTE,
    async agir(c) {
      const { db, corps, param, maintenant } = c;
      const site = await lireSite(c);
      const mission = await db.prepare(`SELECT ${COLONNES_MISSION}, ${OUVERTES} AS ouvertes FROM missions m WHERE m.client_id = ?1 AND m.id = ?2`)
        .bind(site.id, param("missionId")).first<LigneMission & { ouvertes: number }>();
      if (!mission) throw introuvable();
      const { de, vers }: { de: readonly StatutMission[]; vers: StatutMission } = ACTIONS[corps.action];
      if (!de.includes(mission.statut)) throw new Refus(409, "transition", "Cette mission n'en est plus là. Rechargez la page, puis recommencez.");
      const reprise = corps.action === "reprendre";
      if (reprise && mission.statut !== "a_verifier" && mission.ouvertes >= MISSION.ouvertes) throw tropOuvertes();
      const nouveau = reprise ? await mesurerDepart(db, site.id, mission, false) : null;
      const n = {
        fait: corps.action === "faite" ? maintenant : reprise ? null : mission.fait_le, clos: corps.action === "abandonner" ? maintenant : null,
        note: corps.note === undefined ? mission.note : corps.note, mesures: corps.action === "abandonner" ? mission.mesures : "[]",
      };
      // Le statut lu est vérifié en écrivant : un arbitrage ou un collègue a pu le changer entre-temps.
      const { meta } = await sansDoublon(db.prepare(
        `UPDATE missions SET statut = ?3, fait_le = ?4, clos_le = ?5, note = ?6, mesures = ?7, depart = ?8, lecture = ?9, domaine = ?10 WHERE client_id = ?1 AND id = ?2 AND statut = ?11`,
      ).bind(site.id, mission.id, vers, n.fait, n.clos, n.note, n.mesures, nouveau ? JSON.stringify(nouveau.depart) : mission.depart, nouveau ? lectureDe(site) : mission.lecture, nouveau ? nouveau.cible.domaine : mission.domaine, mission.statut).run());
      if (meta.changes !== 1) throw new Refus(409, "transition", "Cette mission n'en est plus là. Rechargez la page, puis recommencez.");
    },
  }),
  route("DELETE", "/api/clients/:clientId/missions/:missionId", {
    acces: AGENCE,
    async agir({ db, param }) {
      const { meta } = await db.prepare("DELETE FROM missions WHERE id = ?2 AND client_id = ?1").bind(param("clientId"), param("missionId")).run();
      if (meta.changes !== 1) throw introuvable();
    },
  }),

  // Plan d'actions : ce que les mesures recommandent, et ce que l'agence en a fait

  route("GET", "/api/clients/:clientId/plan", {
    acces: AGENCE,
    async agir(c): Promise<VuePlan> {
      const site = await lireSite(c);
      return lirePlan(c.db, { id: site.id, nom: site.nom }, site.prochain_releve, await chargerPlan(c, site));
    },
  }),
  route("PATCH", "/api/clients/:clientId/plan", {
    acces: AGENCE,
    corps: objet({
      cle: { nom: "Action", lire: texte(3, 200) }, statut: { nom: "Statut", lire: choix(STATUTS_ACTION) },
      responsable: { nom: "Responsable", lire: nullable(jeton(1, 64)) }, echeance: { nom: "Échéance", lire: nullable(entier(0, Number.MAX_SAFE_INTEGER)) },
      etapes: { nom: "Étapes", lire: liste(entier(0, 9), 0, 10) }, note: { nom: "Note", lire: NOTE },
    }),
    async agir(c) {
      const { db, corps, session, maintenant } = c;
      const site = await lireSite(c);
      // Seule une action affichée se suit : la table ne reçoit aucune clé inventée.
      const visee = (await chargerPlan(c, site)).recommandations.find((r) => r.cle === corps.cle);
      if (!visee) throw introuvable();
      if (corps.responsable && !(await db.prepare("SELECT 1 FROM utilisateurs WHERE id = ?1 AND role <> 'client' AND desactive_le IS NULL").bind(corps.responsable).first())) throw new Refus(422, "saisie", "Responsable : personne inconnue");
      if (corps.echeance !== null && corps.echeance > maintenant + 800 * JOUR) throw new Refus(422, "saisie", "Échéance : une date dans les deux ans");
      const avant = await db.prepare("SELECT statut, le FROM plan_actions WHERE client_id = ?1 AND cle = ?2").bind(site.id, corps.cle).first<{ statut: string; le: number }>();
      const par = session.nom.split(" ")[0]!;
      // La date est celle du dernier changement de statut : cocher une étape ne la déplace pas. Observée de nouveau après avoir été faite, une action se refait.
      const change = avant?.statut !== corps.statut || (corps.statut === "faite" && avant !== null && visee.vu > avant.le);
      await db.batch([
        db.prepare(
          `INSERT INTO plan_actions (client_id, cle, statut, responsable_id, echeance, etapes, note, par, le) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
           ON CONFLICT (client_id, cle) DO UPDATE SET statut = ?3, responsable_id = ?4, echeance = ?5, etapes = ?6, note = ?7, par = CASE WHEN ?10 THEN ?8 ELSE par END, le = CASE WHEN ?10 THEN ?9 ELSE le END`,
        ).bind(site.id, corps.cle, corps.statut, corps.responsable, corps.echeance, JSON.stringify([...new Set(corps.etapes)].sort()), corps.note, par, maintenant, change ? 1 : 0),
        ...(change && corps.statut === "faite" ? [db.prepare("INSERT INTO plan_faites (client_id, cle, le, par) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING").bind(site.id, corps.cle, maintenant, par)] : []),
      ]);
    },
  }),
  // Revenir sur un "fait" coché par erreur : l'action repart, et son repère quitte la courbe.
  route("POST", "/api/clients/:clientId/plan/annuler", {
    acces: AGENCE, corps: objet({ cle: { nom: "Action", lire: texte(3, 200) } }),
    async agir({ db, param, corps, maintenant }) {
      const cible = [param("clientId"), corps.cle] as const;
      const [, touchees] = await db.batch([
        db.prepare("DELETE FROM plan_faites WHERE client_id = ?1 AND cle = ?2 AND le = (SELECT le FROM plan_actions WHERE client_id = ?1 AND cle = ?2 AND statut = 'faite')").bind(...cible),
        db.prepare("UPDATE plan_actions SET statut = 'a_faire', le = ?3 WHERE client_id = ?1 AND cle = ?2 AND statut IN ('faite', 'ecartee')").bind(...cible, maintenant),
      ]);
      if (touchees!.meta.changes < 1) throw introuvable();
    },
  }),
  // Les actions terminées et les missions mises en ligne, à poser sur la courbe de visibilité.
  route("GET", "/api/clients/:clientId/reperes", {
    acces: AGENCE,
    async agir(c): Promise<RepereAction[]> {
      const site = await lireSite(c);
      const { results } = await c.db.prepare(
        `SELECT le, cle, NULL AS titre FROM plan_faites WHERE client_id = ?1
         UNION ALL SELECT fait_le, NULL, titre FROM missions WHERE client_id = ?1 AND fait_le IS NOT NULL AND statut <> 'abandonnee' ORDER BY 1 DESC LIMIT 200`).bind(site.id).all<RepereAction>();
      return results;
    },
  }),

  // Objectif : un nombre de cases à tenir et une date

  route("POST", "/api/clients/:clientId/objectif", {
    acces: AGENCE, corps: VISEE,
    async agir(c) {
      const { db, corps, maintenant } = c;
      const site = await lireSite(c);
      const derniere = versDerniere(await db.prepare(DERNIERE_MANCHE).bind(site.id).first() ?? undefined);
      if (!derniere) throw new Refus(409, "sans_releve", "Il faut un premier relevé fini pour fixer un objectif.");
      const { tenues, cases } = derniere.manche;
      if (tenues >= cases) throw new Refus(409, "deja_gagne", "Toutes les cases sont déjà acquises.");
      if (corps.cible <= tenues || corps.cible > cases) throw new Refus(422, "saisie", `Cases à tenir : entre ${tenues + 1} et ${cases}`);
      // "Demain" se lit au calendrier du site : à dix heures du soir, demain commence dans deux heures.
      const jour = (instant: number): string => new Intl.DateTimeFormat("en-CA", { timeZone: site.fuseau }).format(instant);
      if (corps.echeance > maintenant + 400 * JOUR || corps.echeance <= maintenant || jour(corps.echeance) === jour(maintenant)) throw new Refus(422, "saisie", "Échéance : une date entre demain et 400 jours");
      await db.prepare(
        `INSERT INTO objectifs (client_id, cible, echeance, depart, cree_le) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (client_id) DO UPDATE SET cible = ?2, echeance = ?3, atteint_le = NULL,
           -- Corriger un objectif en cours garde son départ. Atteint ou dépassé, le suivant repart d'aujourd'hui.
           depart = CASE WHEN atteint_le IS NULL AND echeance > ?5 THEN depart ELSE ?4 END, cree_le = CASE WHEN atteint_le IS NULL AND echeance > ?5 THEN cree_le ELSE ?5 END`,
      ).bind(site.id, corps.cible, corps.echeance, tenues, maintenant).run();
    },
  }),
  route("DELETE", "/api/clients/:clientId/objectif", {
    acces: AGENCE,
    async agir({ db, param }) {
      const { meta } = await db.prepare("DELETE FROM objectifs WHERE client_id = ?1").bind(param("clientId")).run();
      if (meta.changes !== 1) throw introuvable();
    },
  }),

  route("GET", "/api/prise-en-main", {
    acces: AGENCE,
    async agir({ env, db, maintenant }): Promise<PriseEnMain> {
      // Un lien de mot de passe oublié est aussi une invitation : il n'annonce personne de nouveau.
      const etat = (await db.prepare(
        `SELECT (SELECT id FROM clients ORDER BY cree_le, id LIMIT 1) AS site, EXISTS (SELECT 1 FROM releves WHERE recues > 0) AS releve, EXISTS (SELECT 1 FROM acces_robots) AS acces,
           EXISTS (SELECT 1 FROM missions) AS mission, (SELECT COUNT(*) FROM utilisateurs WHERE desactive_le IS NULL) > 1
             OR EXISTS (SELECT 1 FROM invitations WHERE utilisee_le IS NULL AND utilisateur_id IS NULL AND expire_le > ?1) AS equipe`,
      ).bind(maintenant).first<{ site: string | null; releve: number; acces: number; mission: number; equipe: number }>())!;
      return {
        site: etat.site,
        etapes: [
          { cle: "cles", fait: MOTEURS.some((moteur) => cleDe(env, moteur) !== null) }, { cle: "projet", fait: etat.site !== null }, { cle: "releve", fait: etat.releve === 1 },
          { cle: "acces", fait: etat.acces === 1 }, { cle: "mission", fait: etat.mission === 1 }, { cle: "equipe", fait: etat.equipe === 1 },
        ],
      };
    },
  }),
];
