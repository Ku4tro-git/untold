// Lecture des mesures, lancement des relevés et réponses recopiées depuis l'application d'un moteur.

import { assainir } from "../../commun/marqueurs.ts";
import { MOTEURS, type MoteurId } from "../../commun/moteurs.ts";
import { lirePlage, PERIODES, type Avancement, type ControleAcces, type DateReleve, type DetailQuestion, type Filtres, type LigneExport, type PageSource, type Periode, type Plage, type Pointage, type Rapport, type Reponse, type SourceReponse, type VueAcces, type VueAffirmations, type VueSentiment } from "../../commun/types.ts";
import { controlerAcces } from "../acces.ts";
import { analyser, versConnu, versMarque, type LigneGeo, type LigneMarque } from "../analyse.ts";
import { DEMANDER_ARBITRAGE } from "../jeu.ts";
import { versControle } from "../manches.ts";
import { Carnet, reprendreLiens } from "../moteurs/commun.ts";
import { calculerEcart, calculerRecherches, calculerSources, calculerVerbatims } from "../onglets.ts";
import { introuvable, Refus } from "../refus.ts";
import { interrompre, lancerReleve, NOMS_CONNUS, noterNouveaute } from "../releves.ts";
import { chargerReglages } from "../reglages.ts";
import { calculerAffirmations, calculerSentiment, direArret } from "../sentiment.ts";
import { AGENCE, Brut, route, TOUS, type Contexte, type Route } from "../routeur.ts";
import { empreinte, identifiant } from "../securite/jetons.ts";
import { booleen, choix, jeton, liste, objet, texte, texteLong } from "../valider.ts";
import { cadrer, calculerPointage, COLONNES_RELEVE, DANS_LA_TRANCHE, estToute, lierA, listerReleves, pourLecteur, versReleve, vueGardee, type Client } from "../vues.ts";

async function lireClient(c: Contexte): Promise<Client> {
  const client = await c.db.prepare("SELECT id, nom FROM clients WHERE id = ?1").bind(c.param("clientId")).first<Client>();
  if (!client) throw introuvable();
  return client;
}

/** Un ou plusieurs moteurs, remis dans l'ordre : la même sélection donne la même vue gardée. */
function lireMoteurs(valeur: string): string {
  if (valeur === "tous") return valeur;
  const demandes = valeur.split(",").slice(0, 10).map((m) => choix(MOTEURS)(m, "Fournisseur"));
  const retenus = MOTEURS.filter((m) => demandes.includes(m));
  return retenus.length === MOTEURS.length ? "tous" : retenus.join(",");
}

/** Une plage de relevés de ce site, remise dans l'ordre des dates. Un relevé inconnu est refusé, comme une catégorie inconnue. */
async function lireReleves(db: D1Database, clientId: string, valeur: string, nom: string): Promise<Plage> {
  const lue = lirePlage(valeur);
  const { results } = lue ? await db.prepare("SELECT id FROM releves WHERE client_id = ?1 AND id IN (?2, ?3) ORDER BY cree_le").bind(clientId, ...lue).all<{ id: string }>() : { results: [] };
  if (!lue || results.length < new Set(lue).size) throw new Refus(422, "saisie", `${nom} : relevé introuvable`);
  return `${results[0]!.id}~${results.at(-1)!.id}`;
}

/** Client et filtres communs aux onglets. Une catégorie inconnue est refusée : elle remplirait la base de vues vides. */
async function lireDemande(c: Contexte): Promise<{ client: Client; filtres: Filtres }> {
  const lire = (nom: string): string | null => c.url.searchParams.get(nom);
  const demandee = lire("periode") ?? "dernier";
  const moteur = lireMoteurs(lire("moteur") ?? "tous");
  const theme = lire("theme");
  const client = await lireClient(c);
  const periode: Periode = estToute(demandee) || !demandee.includes("~") ? choix(PERIODES)(demandee, "Période") : await lireReleves(c.db, client.id, demandee, "Période");
  const enFace = lire("comparer");
  const comparer = enFace === null ? null : await lireReleves(c.db, client.id, enFace, "Comparaison");
  if (theme !== null && !(await c.db.prepare("SELECT 1 FROM questions WHERE client_id = ?1 AND COALESCE(theme, '') = ?2").bind(client.id, theme).first())) {
    throw new Refus(422, "saisie", "Catégorie : aucune question ne la porte");
  }
  return { client, filtres: { periode, moteur, theme, comparer } };
}

/** Un onglet : une vue calculée pour ces filtres, gardée en base jusqu'à la prochaine donnée. */
const garder = (c: Contexte, nom: string, { client, filtres }: { client: Client; filtres: Filtres }, calculer: typeof calculerPointage | typeof calculerSources | typeof calculerRecherches | typeof calculerVerbatims | typeof calculerEcart | typeof calculerSentiment): Promise<string> =>
  vueGardee(c.db, client.id, `${nom}:${filtres.periode}:${filtres.comparer ?? ""}:${filtres.moteur}${filtres.theme === null ? "" : `:${filtres.theme}`}`, c.maintenant, () => calculer(c.db, client, filtres, c.maintenant));

type LigneReponse = {
  id: string; moteur: MoteurId; origine: "api" | "application"; modele: string | null; texte: string | null; extrait: string | null;
  sources: string; requetes: string; nomme: number; cite: number; recherche: number; rang: number | null; tronquee: number; cree_le: number;
};
const COLONNES_REPONSE = "id, moteur, origine, modele, texte, extrait, sources, requetes, nomme, cite, recherche, rang, tronquee, cree_le";
const versReponse = (l: LigneReponse): Reponse => ({
  id: l.id, moteur: l.moteur, origine: l.origine, modele: l.modele, texte: l.texte, extrait: l.extrait,
  sources: JSON.parse(l.sources) as SourceReponse[], requetes: JSON.parse(l.requetes) as string[],
  nomme: l.nomme === 1, cite: l.cite === 1, recherche: l.recherche === 1, rang: l.rang, tronquee: l.tronquee === 1, cree: l.cree_le,
});

export const routesSuivi: Route[] = [
  route("GET", "/api/clients/:clientId/pointage", {
    acces: TOUS,
    async agir(c) {
      const vue = await garder(c, "pointage", await lireDemande(c), calculerPointage);
      return c.session.role === "client" ? pourLecteur(JSON.parse(vue) as Pointage) : new Brut(vue);
    },
  }),
  route("GET", "/api/clients/:clientId/sources", {
    acces: TOUS, agir: async (c) => new Brut(await garder(c, "sources", await lireDemande(c), calculerSources)),
  }),
  route("GET", "/api/clients/:clientId/recherches", {
    acces: TOUS, agir: async (c) => new Brut(await garder(c, "recherches", await lireDemande(c), calculerRecherches)),
  }),
  route("GET", "/api/clients/:clientId/verbatims", {
    acces: TOUS, agir: async (c) => new Brut(await garder(c, "verbatims", await lireDemande(c), calculerVerbatims)),
  }),
  route("GET", "/api/clients/:clientId/ecart", {
    acces: TOUS, agir: async (c) => new Brut(await garder(c, "ecart", await lireDemande(c), calculerEcart)),
  }),
  // Réservé à l'agence : une critique se lit et se vérifie avant d'être montrée à un client.
  route("GET", "/api/clients/:clientId/sentiment", {
    acces: AGENCE,
    async agir(c): Promise<VueSentiment> {
      const demande = await lireDemande(c);
      const vue = JSON.parse(await garder(c, "sentiment", demande, calculerSentiment)) as Omit<VueSentiment, "arret">;
      return { ...vue, arret: vue.attente > 0 ? await direArret(c.env, demande.client.id, c.maintenant) : null };
    },
  }),
  route("GET", "/api/clients/:clientId/affirmations", {
    acces: AGENCE,
    async agir(c): Promise<Brut> {
      const client = await lireClient(c);
      return new Brut(await vueGardee(c.db, client.id, "affirmations", c.maintenant, (): Promise<VueAffirmations> => calculerAffirmations(c.db, client, c.maintenant)));
    },
  }),
  // Le site n'est pas à jour, ou le rapprochement est faux : l'agence écarte le passage, pour toutes les phrases qu'il contredit.
  route("PATCH", "/api/clients/:clientId/affirmations/:affirmationId", {
    acces: AGENCE, corps: objet({ ecartee: { nom: "Écartée", lire: booleen } }),
    async agir({ db, param, corps, maintenant }) {
      const [touchees] = await db.batch([
        db.prepare("UPDATE affirmations SET ecartee_le = ?3 WHERE client_id = ?1 AND verdict = 'contredite' AND (url, preuve) = (SELECT url, preuve FROM affirmations WHERE client_id = ?1 AND id = ?2)")
          .bind(param("clientId"), param("affirmationId"), corps.ecartee ? maintenant : null),
        db.prepare("UPDATE clients SET version_donnees = version_donnees + 1 WHERE id = ?1").bind(param("clientId")),
      ]);
      if (touchees!.meta.changes < 1) throw introuvable();
    },
  }),
  // Relire le site après l'avoir corrigé. La lecture est gratuite, la comparaison qui suit passe par le plafond.
  route("POST", "/api/clients/:clientId/affirmations/relire", {
    acces: AGENCE, sensible: true,
    async agir(c) {
      const client = await lireClient(c);
      await c.db.batch([
        c.db.prepare("DELETE FROM pages_site WHERE client_id = ?1").bind(client.id),
        c.db.prepare("UPDATE affirmations SET verdict = NULL, preuve = NULL, url = NULL, essais = 0 WHERE client_id = ?1").bind(client.id),
        c.db.prepare("UPDATE clients SET version_donnees = version_donnees + 1 WHERE id = ?1").bind(client.id),
      ]);
    },
  }),
  // Les dates proposées dans les filtres. Un an de relevés quotidiens tient dans la limite.
  route("GET", "/api/clients/:clientId/releves", {
    acces: TOUS,
    async agir(c): Promise<DateReleve[]> {
      const client = await lireClient(c);
      return (await listerReleves(c.db, client.id, 400)).map(({ id, cree, prevues, recues }) => ({ id, cree, prevues, recues }));
    },
  }),

  route("GET", "/api/clients/:clientId/pages", {
    acces: TOUS,
    async agir(c): Promise<PageSource[]> {
      const { client, filtres } = await lireDemande(c);
      const domaine = texte(1, 253)(c.url.searchParams.get("domaine"), "Domaine");
      const { voulue } = await cadrer(c.db, client, filtres, await listerReleves(c.db, client.id), c.maintenant);
      const { results } = await lierA(c.db, client, filtres)(
        `SELECT url, MAX(titre) AS titre, SUM(citee) AS n, SUM(1 - citee) AS lues FROM (
           SELECT json_extract(s.value, '$.u') AS url, MAX(json_extract(s.value, '$.t')) AS titre, MAX(json_extract(s.value, '$.c')) AS citee
         FROM reponses p, json_each(p.sources) s
         WHERE ${DANS_LA_TRANCHE} AND p.origine = 'api' AND p.recherche = 1 AND json_extract(s.value, '$.d') = ?7
           GROUP BY 1, p.id)
         GROUP BY url ORDER BY n DESC, lues DESC, url LIMIT 30`, voulue, domaine,
      ).all<PageSource>();
      return results;
    },
  }),

  // Ce que le site laisse lire aux robots des moteurs
  route("GET", "/api/clients/:clientId/acces", {
    acces: TOUS,
    async agir(c): Promise<VueAcces> {
      const client = await lireClient(c);
      const [marque, garde] = await c.db.batch([
        c.db.prepare("SELECT domaines FROM marques WHERE client_id = ?1 AND est_client = 1").bind(client.id),
        c.db.prepare("SELECT contenu FROM acces_robots WHERE client_id = ?1").bind(client.id),
      ]);
      const domaines = JSON.parse((marque!.results[0] as { domaines: string } | undefined)?.domaines ?? "[]") as string[];
      const contenu = (garde!.results[0] as { contenu: string } | undefined)?.contenu;
      // Un domaine retiré de la fiche emporte son dernier contrôle.
      return { client, domaines, controle: versControle(contenu, domaines) };
    },
  }),
  route("POST", "/api/clients/:clientId/acces", {
    acces: AGENCE, sensible: true, corps: objet({ domaine: { nom: "Site", lire: texte(3, 253) } }),
    async agir({ db, param, corps, maintenant }): Promise<ControleAcces> {
      const id = param("clientId");
      const marque = await db.prepare("SELECT domaines FROM marques WHERE client_id = ?1 AND est_client = 1").bind(id).first<{ domaines: string }>();
      if (!marque) throw introuvable();
      if (!(JSON.parse(marque.domaines) as string[]).includes(corps.domaine)) throw new Refus(422, "saisie", "Site : seul un domaine enregistré dans la fiche se vérifie");
      const controle = await controlerAcces(corps.domaine, maintenant);
      await db.batch([
        db.prepare("INSERT INTO acces_robots (client_id, contenu, verifie_le) VALUES (?1, ?2, ?3) ON CONFLICT (client_id) DO UPDATE SET contenu = ?2, verifie_le = ?3")
          .bind(id, JSON.stringify(controle), maintenant),
        db.prepare(`UPDATE clients SET version_donnees = version_donnees + 1, ${DEMANDER_ARBITRAGE} WHERE id = ?1`).bind(id),
      ]);
      return controle;
    },
  }),

  route("GET", "/api/clients/:clientId/questions/:questionId", {
    acces: TOUS,
    async agir(c): Promise<DetailQuestion> {
      const client = await lireClient(c);
      const { db, param, url } = c;
      const lier = (sql: string): D1PreparedStatement => db.prepare(sql).bind(client.id, param("questionId"));
      const [questions, marques, historique] = await db.batch([
        lier("SELECT id, texte, theme, active FROM questions WHERE client_id = ?1 AND id = ?2"),
        db.prepare("SELECT * FROM marques WHERE client_id = ?1 ORDER BY est_client DESC, cree_le").bind(client.id),
        lier(
          `SELECT releve_id, moteur, MIN(cree_le) AS date, COUNT(*) AS n, SUM(nomme) AS nomme, SUM(cite) AS cite, SUM(recherche) AS citables, AVG(rang) AS rang,
             group_concat(nomme + 2 * cite, '' ORDER BY cree_le, id) AS traits
           FROM reponses WHERE client_id = ?1 AND question_id = ?2 AND origine = 'api' GROUP BY releve_id, moteur ORDER BY date DESC LIMIT 60`),
      ]);
      const question = questions!.results[0] as { id: string; texte: string; theme: string | null; active: number } | undefined;
      if (!question) throw introuvable();
      const releves: DetailQuestion["historique"] = [];
      for (const l of historique!.results as Array<{ releve_id: string; moteur: MoteurId; date: number; n: number; nomme: number; cite: number; citables: number; rang: number | null; traits: string }>) {
        let releve = releves.find((r) => r.releveId === l.releve_id);
        if (!releve) releves.push((releve = { releveId: l.releve_id, date: l.date, cases: {} }));
        releve.cases[l.moteur] = { n: l.n, nomme: l.nomme, cite: l.cite, citables: l.citables, rang: l.rang === null ? null : Math.round(l.rang * 10) / 10, traits: l.traits };
      }
      const voulu = url.searchParams.get("releve");
      const releveId = releves.find((r) => r.releveId === voulu)?.releveId ?? releves[0]?.releveId ?? null;
      const [reponses, observations, geo] = await db.batch([
        db.prepare(`SELECT ${COLONNES_REPONSE} FROM reponses WHERE client_id = ?1 AND question_id = ?2 AND origine = 'api' AND releve_id = ?3 ORDER BY moteur, cree_le LIMIT 30`)
          .bind(client.id, question.id, releveId ?? ""),
        lier(`SELECT ${COLONNES_REPONSE} FROM reponses WHERE client_id = ?1 AND question_id = ?2 AND origine = 'application' ORDER BY cree_le DESC LIMIT 20`),
        db.prepare(
          `SELECT DISTINCT g.id, g.nom FROM reponses p, json_each(p.geo) v CROSS JOIN concurrents_geo g ON g.client_id = ?1 AND g.cle = json_extract(v.value, '$.k') AND g.ecarte = 0
           WHERE p.client_id = ?1 AND p.question_id = ?2 AND (p.releve_id = ?3 OR p.origine = 'application') ORDER BY g.nom LIMIT 200`,
        ).bind(client.id, question.id, releveId ?? ""),
      ]);
      return {
        client, question: { ...question, active: question.active === 1 },
        marques: (marques!.results as LigneMarque[]).map(versMarque),
        geo: c.session.role === "client" ? [] : (geo!.results as DetailQuestion["geo"]),
        historique: releves.slice(0, 20), releveId,
        reponses: (reponses!.results as LigneReponse[]).map(versReponse),
        observations: (observations!.results as LigneReponse[]).map(versReponse),
      };
    },
  }),

  // Réponse vue dans l'application et recopiée à la main : elle sert à mesurer l'écart avec l'API.
  route("POST", "/api/clients/:clientId/questions/:questionId/observations", {
    acces: AGENCE, tailleMax: 120_000,
    corps: objet({
      moteur: { nom: "Moteur", lire: choix(MOTEURS) },
      texte: { nom: "Réponse", lire: texteLong(40, 30_000) },
      adresses: { nom: "Sources affichées", lire: liste(texte(1, 2_000), 0, 40) },
    }),
    async agir({ db, param, corps, maintenant, journal }) {
      const [questions, marques, connus] = await db.batch([
        db.prepare("SELECT q.texte, c.version_marques AS v, c.ville, c.region FROM questions q JOIN clients c ON c.id = q.client_id WHERE q.id = ?1 AND q.client_id = ?2").bind(param("questionId"), param("clientId")),
        db.prepare("SELECT * FROM marques WHERE client_id = ?1").bind(param("clientId")),
        db.prepare(NOMS_CONNUS).bind(param("clientId")),
      ]);
      const question = questions!.results[0] as { texte: string; v: number; ville: string | null; region: string | null } | undefined;
      if (!question) throw introuvable();
      const carnet = new Carnet();
      const lu = reprendreLiens(assainir(corps.texte), carnet);
      for (const adresse of corps.adresses) carnet.noter(/^https?:\/\//i.test(adresse) ? adresse : `https://${adresse}`, "", true);
      const a = analyser(lu, carnet.sources, {
        marques: (marques!.results as LigneMarque[]).map(versMarque), connus: (connus!.results as LigneGeo[]).map(versConnu), lieux: [question.ville, question.region],
      });
      await db.batch([
        db.prepare(
          `INSERT INTO reponses (id, client_id, question_id, moteur, origine, texte, sources, geo, mentions, nomme, cite, rang, extrait, version_marques, cree_le)
           VALUES (?1, ?2, ?3, ?4, 'application', ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`,
        ).bind(identifiant(), param("clientId"), param("questionId"), corps.moteur, lu, a.sources, a.geo, a.mentions, a.nomme, a.cite, a.rang, a.extrait, question.v, maintenant),
        noterNouveaute(db, param("clientId"), question.v),
        await journal("observation_ajoutee", question.texte.slice(0, 120)),
      ]);
      return { nomme: a.nomme === 1, cite: a.cite === 1 };
    },
  }),
  route("DELETE", "/api/clients/:clientId/observations/:reponseId", {
    acces: AGENCE,
    async agir({ db, param }) {
      const { meta } = await db.prepare("DELETE FROM reponses WHERE id = ?1 AND client_id = ?2 AND origine = 'application'").bind(param("reponseId"), param("clientId")).run();
      if (meta.changes !== 1) throw introuvable();
      await db.prepare("UPDATE clients SET version_donnees = version_donnees + 1 WHERE id = ?1").bind(param("clientId")).run();
    },
  }),

  // Relevés

  route("GET", "/api/clients/:clientId/avancement", {
    acces: TOUS,
    async agir({ db, param, session }): Promise<Avancement> {
      const interne = session.role !== "client";
      // Un relevé programmé qui n'a pas pu partir (plafond, clé absente) compte aussi : l'agence doit le voir.
      const ligne = await db.prepare(`SELECT ${COLONNES_RELEVE} FROM releves WHERE client_id = ?1 AND (prevues > 0 OR ?2) ORDER BY statut = 'encours' DESC, cree_le DESC LIMIT 1`)
        .bind(param("clientId"), interne ? 1 : 0).first<Parameters<typeof versReleve>[0]>();
      if (!ligne) return { releve: null, faites: 0, attente: 0, echecs: 0, moteurs: [], erreurs: [] };
      const { results } = await db.prepare(
        // Une question en route n'est plus en échec, même si elle garde la trace du précédent.
        `SELECT moteur, statut, CASE WHEN statut <> 'encours' THEN erreur END AS erreur, MAX(detail) AS detail, COUNT(*) AS n
         FROM taches WHERE releve_id = ?1 GROUP BY 1, 2, 3`,
      ).bind(ligne.id).all<{ moteur: MoteurId; statut: string; erreur: string | null; detail: string | null; n: number }>();
      const { results: recues } = await db.prepare(
        `SELECT moteur, COUNT(*) AS n, group_concat(nomme + 2 * cite, '' ORDER BY cree_le, id) AS traits FROM reponses
         WHERE client_id = ?1 AND cree_le >= ?2 AND releve_id = ?3 GROUP BY moteur`,
      ).bind(param("clientId"), ligne.cree_le, ligne.id).all<{ moteur: MoteurId; n: number; traits: string }>();
      const compter = (statuts: string[]): number => results.filter((r) => statuts.includes(r.statut)).reduce((t, r) => t + r.n, 0);
      return {
        releve: { ...versReleve(ligne), motif: interne ? ligne.motif : null }, faites: recues.reduce((t, r) => t + r.n, 0), attente: compter(["attente", "encours"]), echecs: compter(["echec"]),
        moteurs: MOTEURS.flatMap((moteur) => {
          const recue = recues.find((r) => r.moteur === moteur);
          const prevues = (recue?.n ?? 0) + results.filter((r) => r.moteur === moteur).reduce((t, r) => t + r.n, 0);
          return prevues > 0 ? [{ moteur, traits: recue?.traits ?? "", prevues }] : [];
        }),
        // Le message du fournisseur aide à réparer : il est réservé à l'agence.
        erreurs: !interne ? [] : results.filter((r) => r.erreur)
          .map((r) => ({ moteur: r.moteur, code: r.erreur!, detail: r.detail ?? "", n: r.n })),
      };
    },
  }),
  route("POST", "/api/clients/:clientId/releves", {
    acces: AGENCE,
    async agir(c) {
      const client = await lireClient(c);
      const releve = await lancerReleve(c.env, client.id, "manuel", c.maintenant);
      await (await c.journal("releve_lance", client.nom)).run();
      return releve;
    },
  }),
  route("DELETE", "/api/clients/:clientId/releves/:releveId", {
    acces: AGENCE,
    async agir({ db, param, maintenant, journal }) {
      const releve = await db.prepare("SELECT id FROM releves WHERE id = ?1 AND client_id = ?2 AND statut = 'encours'").bind(param("releveId"), param("clientId")).first();
      if (!releve) throw introuvable();
      await interrompre(db, [param("releveId")], "annule", maintenant);
      await (await journal("releve_annule")).run();
    },
  }),

  // Le fichier CSV est fabriqué dans le navigateur à partir de ces pages de 400 lignes. Chacune reprend après
  // la dernière ligne reçue : sauter les précédentes obligerait la base à les relire toutes à chaque page.
  route("GET", "/api/clients/:clientId/export", {
    acces: TOUS,
    async agir(c): Promise<{ lignes: LigneExport[]; suite: string | null }> {
      const { client, filtres } = await lireDemande(c);
      const apres = c.url.searchParams.get("apres");
      const [, date, reponse] = apres === null ? [null, "0", ""] : (/^(\d{1,15})-([A-Za-z0-9_-]{1,64})$/.exec(apres) ?? []);
      if (date === undefined || reponse === undefined) throw new Refus(422, "saisie", "Suite de l'export : valeur non reconnue");
      const { voulue } = await cadrer(c.db, client, filtres, await listerReleves(c.db, client.id), c.maintenant, Infinity);
      const { results } = await lierA(c.db, client, filtres)(
        `SELECT p.id, p.cree_le, q.texte, q.theme, p.moteur, p.modele, p.origine, p.nomme, p.cite, p.recherche, p.rang, p.extrait,
           (SELECT json_group_array(b.nom ORDER BY json_extract(m.value, '$.r')) FROM json_each(p.mentions) m CROSS JOIN marques b ON b.id = json_extract(m.value, '$.m')) AS suivies,
           (SELECT json_group_array(g.nom ORDER BY json_extract(v.value, '$.p')) FROM json_each(p.geo) v
            CROSS JOIN concurrents_geo g ON g.client_id = p.client_id AND g.cle = json_extract(v.value, '$.k') AND g.ecarte = 0) AS geo,
           (SELECT json_group_array(json_extract(s.value, '$.u')) FROM json_each(p.sources) s WHERE p.recherche = 1 AND json_extract(s.value, '$.c') = 1) AS adresses
         FROM (SELECT * FROM reponses p WHERE ${DANS_LA_TRANCHE} AND (p.cree_le > ?7 OR p.id > ?8) ORDER BY p.cree_le, p.id LIMIT 401) p
         JOIN questions q ON q.id = p.question_id ORDER BY p.cree_le, p.id`,
        { ...voulue, debut: Math.max(voulue.debut, Number(date)) }, Number(date), reponse,
      ).all<{
        id: string; cree_le: number; texte: string; theme: string | null; moteur: MoteurId; modele: string | null; origine: string;
        nomme: number; cite: number; recherche: number; rang: number | null; extrait: string | null; suivies: string; geo: string; adresses: string;
      }>();
      return {
        lignes: results.slice(0, 400).map((l) => ({
          date: l.cree_le, question: l.texte, theme: l.theme, moteur: l.moteur, modele: l.modele, origine: l.origine,
          // Sans recherche web, la case "Site cité" reste vide : un "non" laisserait croire à une mesure.
          nomme: l.nomme === 1, cite: l.recherche === 1 ? l.cite === 1 : null, rang: l.rang, extrait: l.extrait, sources: JSON.parse(l.adresses) as string[],
          marques: JSON.parse(l.suivies) as string[], geo: c.session.role === "client" ? null : JSON.parse(l.geo) as string[],
        })),
        suite: results.length > 400 ? `${results[399]!.cree_le}-${results[399]!.id}` : null,
      };
    },
  }),

  // Rapport ouvert avec un lien de partage, sans compte

  route("POST", "/api/rapport", {
    acces: "public", sensible: true,
    corps: objet({ jeton: { nom: "Lien", lire: jeton(43, 43) }, periode: { nom: "Période", lire: choix(PERIODES) } }),
    async agir({ db, corps, maintenant }): Promise<Rapport> {
      const cle = await empreinte(corps.jeton);
      const partage = await db.prepare(
        "SELECT p.id, p.expire_le, p.derniere_vue, c.id AS client_id, c.nom FROM partages p JOIN clients c ON c.id = p.client_id WHERE p.empreinte = ?1 AND p.expire_le > ?2",
      ).bind(cle, maintenant).first<{ id: string; expire_le: number; derniere_vue: number | null; client_id: string; nom: string }>();
      if (!partage) throw new Refus(404, "partage", "Ce lien a expiré ou a été révoqué. Demandez-en un nouveau à votre agence.");
      if (maintenant - (partage.derniere_vue ?? 0) > 3_600_000) {
        await db.prepare("UPDATE partages SET derniere_vue = ?1 WHERE id = ?2").bind(maintenant, partage.id).run().catch(() => undefined);
      }
      const pointage = JSON.parse(await vueGardee(db, partage.client_id, `pointage:${corps.periode}::tous`, maintenant,
        () => calculerPointage(db, { id: partage.client_id, nom: partage.nom }, { periode: corps.periode, moteur: "tous", theme: null, comparer: null }, maintenant))) as Rapport["pointage"];
      return { agence: (await chargerReglages(db)).agence, expire: partage.expire_le, pointage: pourLecteur(pointage) };
    },
  }),
];
