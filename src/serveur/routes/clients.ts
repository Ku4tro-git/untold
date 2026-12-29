// Fiches clients : identité, marques suivies, questions, rythme, partage.

import { moisDe, prochainReleve } from "../../commun/calendrier.ts";
import { MOTEURS, type MoteurId } from "../../commun/moteurs.ts";
import type { Compte, FicheClient, LigneClient, Manche, Partage, ResumeJeu, StatutReleve } from "../../commun/types.ts";
import { lireSite } from "../../commun/urls.ts";
import { versMarque, type LigneMarque } from "../analyse.ts";
import { DEMANDER_CLASSEMENT } from "../classement.ts";
import { DEMANDER_ARBITRAGE } from "../jeu.ts";
import { interdit, introuvable, Refus } from "../refus.ts";
import { chargerReglages, estimations } from "../reglages.ts";
import { AGENCE, route, TOUS, type Contexte, type Route } from "../routeur.ts";
import { empreinte, identifiant, jetonAleatoire } from "../securite/jetons.ts";
import { relireAvec } from "../tri.ts";
import { booleen, choix, decimal, entier, jeton as lireJeton, liste, nullable, objet, puis, texte } from "../valider.ts";

const JOUR = 86_400_000;
const QUESTIONS_MAX = 100;
const SITES_MAX = 30;
const CONCURRENTS_MAX = 20;

const PAYS = puis(texte(2, 2), (v) => (/^[A-Za-z]{2}$/.test(v) ? v.toUpperCase() : null), "code de pays sur deux lettres, par exemple FR");
const FUSEAU = puis(texte(3, 60), (v) => {
  try {
    return new Intl.DateTimeFormat("fr", { timeZone: v }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}, "fuseau horaire non reconnu");
const DOMAINES = liste(puis(texte(3, 300), lireSite, "indiquez un domaine à la marque, par exemple exemple.fr, sans page à la suite"), 0, 10);

const lireMoteurs = puis(liste(choix(MOTEURS), 1, 3), (v) => MOTEURS.filter((m) => v.includes(m)), "au moins un moteur");

const FORME_MARQUE = {
  nom: { nom: "Nom", lire: texte(2, 80) },
  variantes: { nom: "Autres écritures du nom", lire: liste(texte(2, 80), 0, 15) },
  domaines: { nom: "Domaines", lire: DOMAINES },
  casse: { nom: "Respect des majuscules", lire: booleen },
} as const;

const FORME_CLIENT = {
  nom: { nom: "Nom du client", lire: texte(2, 80), facultatif: true },
  projetId: { nom: "Projet", lire: nullable(lireJeton(1, 64)), facultatif: true },
  statut: { nom: "Statut", lire: choix(["actif", "pause"]), facultatif: true },
  pays: { nom: "Pays", lire: PAYS, facultatif: true },
  ville: { nom: "Ville", lire: nullable(texte(1, 80)), facultatif: true },
  region: { nom: "Région", lire: nullable(texte(1, 80)), facultatif: true },
  fuseau: { nom: "Fuseau horaire", lire: FUSEAU, facultatif: true },
  moteurs: { nom: "Moteurs", lire: lireMoteurs, facultatif: true },
  frequence: { nom: "Rythme", lire: choix(["quotidien", "hebdomadaire", "mensuel", "manuel"]), facultatif: true },
  jour: { nom: "Jour", lire: entier(1, 28), facultatif: true },
  heure: { nom: "Heure", lire: entier(0, 23), facultatif: true },
  repetitions: { nom: "Répétitions", lire: entier(1, 10), facultatif: true },
  plafond: { nom: "Plafond mensuel", lire: nullable(decimal(0, 100_000)), facultatif: true },
  jeuClient: { nom: "Terrain montré au client", lire: booleen, facultatif: true },
} as const;

type LigneFiche = {
  id: string; nom: string; projet_id: string; projet: string; statut: "actif" | "pause"; pays: string; ville: string | null; region: string | null; fuseau: string;
  moteurs: string; frequence: FicheClient["frequence"]; jour: number; heure: number; repetitions: number;
  plafond_micro: number | null; prochain_releve: number | null; a_relire: number; jeu_client: number;
};

const FICHE = "SELECT c.*, j.nom AS projet FROM clients c JOIN projets j ON j.id = c.projet_id WHERE c.id = ?1";

/** Refuse un projet inconnu, ou qui a déjà tous ses sites. */
async function verifierProjet(db: D1Database, projetId: string): Promise<void> {
  const projet = await db.prepare("SELECT (SELECT COUNT(*) FROM clients c WHERE c.projet_id = j.id) AS n FROM projets j WHERE j.id = ?1").bind(projetId).first<{ n: number }>();
  if (!projet) throw introuvable();
  if (projet.n >= SITES_MAX) throw new Refus(409, "limite", `${SITES_MAX} sites au maximum par projet.`);
}

/**
 * Les accès des clients et leurs invitations sont attachés à un site de leur projet. Quand ce site s'en va, ils passent
 * à un autre site du même projet : ils ne suivent jamais le site dans un autre projet.
 */
const rattacherAcces = (db: D1Database, siteId: string): D1PreparedStatement[] => ["utilisateurs", "invitations"].map((table) => {
  // Le projet est relu ici, pas reçu de l'appelant : il a pu changer depuis.
  const AUTRES = "FROM clients WHERE projet_id = (SELECT projet_id FROM clients WHERE id = ?1) AND id <> ?1";
  return db.prepare(`UPDATE ${table} SET client_id = (SELECT id ${AUTRES} ORDER BY cree_le, id LIMIT 1) WHERE client_id = ?1 AND EXISTS (SELECT 1 ${AUTRES})`).bind(siteId);
});
const ACCES_ATTACHES = `(EXISTS (SELECT 1 FROM utilisateurs WHERE client_id = ?1) OR EXISTS (SELECT 1 FROM invitations WHERE client_id = ?1 AND utilisee_le IS NULL AND expire_le > ?4))`;
const CLIENTS_DU_PROJET = "EXISTS (SELECT 1 FROM utilisateurs u JOIN clients s ON s.id = u.client_id WHERE s.projet_id = ?2)";

/**
 * Passe un site dans un autre projet, ou dans un projet neuf quand `vers` est nul, et rend l'identifiant du projet d'arrivée.
 * Les conditions sont relues dans la transaction qui déplace : deux gestes au même instant ne laissent pas un compte
 * client suivre le site dans un autre projet.
 */
async function deplacer(db: D1Database, f: LigneFiche, vers: string | null, admin: boolean, maintenant: number, journal: Contexte["journal"]): Promise<string> {
  if (vers) await verifierProjet(db, vers);
  const etat = await db.prepare(
    `SELECT (SELECT COUNT(*) FROM clients WHERE projet_id = ?3) AS sites, ${ACCES_ATTACHES} AS acces, ${CLIENTS_DU_PROJET} AS lecteurs, (SELECT nom FROM projets WHERE id = ?2) AS nom`,
  ).bind(f.id, vers, f.projet_id, maintenant).first<{ sites: number; acces: number; lecteurs: number; nom: string | null }>();
  if (etat!.sites === 1 && !vers) return f.projet_id;
  // Sans autre site où les laisser, ces accès découvriraient ceux du projet d'arrivée.
  if (etat!.sites === 1 && etat!.acces) throw new Refus(409, "acces", "Des accès clients sont attachés à ce projet. Supprimez-les dans Équipe et accès, puis recommencez.");
  // Ouvrir un site à des comptes clients revient à les inviter : le même droit est demandé.
  if (etat!.lecteurs && !admin) throw new Refus(403, "droits", "Des clients ont accès à ce projet et verraient ce site. Demandez à un administrateur de le déplacer.");
  const projetId = vers ?? identifiant();
  const resultats = await db.batch([
    ...(vers ? [] : [db.prepare("INSERT INTO projets (id, nom, cree_le) VALUES (?1, ?2, ?3)").bind(projetId, f.nom, maintenant)]),
    ...rattacherAcces(db, f.id),
    db.prepare(`UPDATE clients SET projet_id = ?2 WHERE id = ?1 AND projet_id = ?3 AND NOT ${ACCES_ATTACHES} AND (?5 OR NOT ${CLIENTS_DU_PROJET})`)
      .bind(f.id, projetId, f.projet_id, maintenant, admin ? 1 : 0),
    oublierProjetVide(db, projetId),
    oublierProjetVide(db, f.projet_id),
  ]);
  if (resultats.at(-3)!.meta.changes !== 1) throw new Refus(409, "deplacement", "Ce projet vient de changer. Rechargez la page, puis recommencez.");
  await (await journal("site_deplace", vers ? `${f.nom}, dans ${etat!.nom}` : `${f.nom}, dans un projet à part`)).run();
  return projetId;
}
const oublierProjetVide = (db: D1Database, projetId: string): D1PreparedStatement =>
  db.prepare("DELETE FROM projets WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM clients WHERE projet_id = ?1)").bind(projetId);

/** À appeler dès qu'une marque change : l'historique est relu avec les nouveaux noms, sans nouvel appel payant. */
const demanderRelecture = (db: D1Database, clientId: string): D1PreparedStatement[] => [
  db.prepare(
    `UPDATE clients SET version_marques = version_marques + 1, version_donnees = version_donnees + 1,
       a_relire = EXISTS (SELECT 1 FROM reponses WHERE client_id = ?1), ${DEMANDER_ARBITRAGE} WHERE id = ?1`,
  ).bind(clientId),
  db.prepare("UPDATE reponses SET echecs_relecture = 0 WHERE client_id = ?1 AND echecs_relecture > 0").bind(clientId),
];

/** Des questions sans catégorie seront rangées au prochain passage. */
const classerBientot = (db: D1Database, clientId: string): D1PreparedStatement => db.prepare(`UPDATE clients SET ${DEMANDER_CLASSEMENT} WHERE id = ?1`).bind(clientId);
const marquerNouveau = (db: D1Database, clientId: string): D1PreparedStatement =>
  db.prepare("UPDATE clients SET version_donnees = version_donnees + 1 WHERE id = ?1").bind(clientId);
/** Une question retirée, remise ou rangée dans une autre catégorie change aussi ce que l'arbitrage lit. */
const arbitrerDeNouveau = (db: D1Database, clientId: string): D1PreparedStatement =>
  db.prepare(`UPDATE clients SET version_donnees = version_donnees + 1, ${DEMANDER_ARBITRAGE} WHERE id = ?1`).bind(clientId);

/** Un concurrent prend la première des cinq couleurs encore libre, et la garde. À partir du sixième, il n'en a pas. */
const insererMarque = (db: D1Database, clientId: string, estClient: boolean, m: { nom: string; variantes: string[]; domaines: string[]; casse: boolean }, maintenant: number): D1PreparedStatement =>
  db.prepare(
    `INSERT INTO marques (id, client_id, nom, est_client, casse, variantes, domaines, cree_le, couleur)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, MIN(c.value) FROM json_each('[1, 2, 3, 4, 5]') c
     WHERE ?4 = 0 AND c.value NOT IN (SELECT couleur FROM marques WHERE client_id = ?2 AND couleur IS NOT NULL)`,
  )
    .bind(identifiant(), clientId, m.nom, estClient ? 1 : 0, m.casse ? 1 : 0, JSON.stringify([...new Set(m.variantes)]), JSON.stringify([...new Set(m.domaines)]), maintenant);

const sansDoublon = (textes: string[]): string[] => {
  const vues = new Set<string>();
  return textes.filter((t) => !vues.has(t.toLowerCase()) && vues.add(t.toLowerCase()));
};

// Une seule instruction pour toute la liste : l'offre gratuite de Cloudflare en admet cinquante par requête.

const insererQuestions = (db: D1Database, clientId: string, textes: string[], theme: string | null, maintenant: number): D1PreparedStatement =>
  db.prepare(
    `INSERT INTO questions (id, client_id, texte, theme, cree_le)
     SELECT json_extract(value, '$.id'), ?1, json_extract(value, '$.texte'), ?2, ?3 + key FROM json_each(?4)`,
  ).bind(clientId, theme, maintenant, JSON.stringify(textes.map((t) => ({ id: identifiant(), texte: t }))));

const insererConcurrents = (db: D1Database, clientId: string, noms: string[], maintenant: number): D1PreparedStatement =>
  db.prepare(
    `INSERT INTO marques (id, client_id, nom, cree_le, couleur)
     SELECT json_extract(value, '$.id'), ?1, json_extract(value, '$.nom'), ?2 + key, CASE WHEN key < 5 THEN key + 1 END FROM json_each(?3)`,
  ).bind(clientId, maintenant, JSON.stringify(noms.map((nom) => ({ id: identifiant(), nom }))));

export const routesClients: Route[] = [
  route("GET", "/api/clients", {
    acces: TOUS,
    async agir({ db, session }): Promise<LigneClient[]> {
      const { results } = await db.prepare(
        `SELECT c.id, c.nom, c.statut, c.prochain_releve, c.projet_id, j.nom AS projet,
           (SELECT json_extract(m.domaines, '$[0]') FROM marques m WHERE m.client_id = c.id AND m.est_client = 1) AS domaine,
           (SELECT json_group_array(t) FROM (SELECT DISTINCT COALESCE(q.theme, '') AS t FROM questions q WHERE q.client_id = c.id ORDER BY t = '', t)) AS themes,
           (SELECT COUNT(*) FROM questions q WHERE q.client_id = c.id AND q.active = 1) AS questions,
           EXISTS (SELECT 1 FROM releves e WHERE e.client_id = c.id AND e.statut = 'encours') AS en_cours,
           (SELECT CASE WHEN statut = 'termine' AND recues < 0.9 * prevues THEN 'echecs' ELSE motif END
            FROM releves WHERE client_id = c.id ORDER BY cree_le DESC LIMIT 1) AS alerte,
           EXISTS (SELECT 1 FROM google_liens g JOIN google_connexion x WHERE g.client_id = c.id) AS google,
           r.id AS releve, r.cree_le, r.termine_le, r.statut AS releve_statut, r.motif, r.origine, r.prevues, r.recues
         FROM clients c JOIN projets j ON j.id = c.projet_id LEFT JOIN releves r ON r.id = (
           SELECT id FROM releves WHERE client_id = c.id AND recues > 0 ORDER BY statut = 'encours', recues < 0.5 * prevues, cree_le DESC LIMIT 1)
         WHERE ?1 = 0 OR c.projet_id = ?2 ORDER BY j.nom COLLATE NOCASE, j.id, c.cree_le, c.id`,
      ).bind(session.role === "client" ? 1 : 0, session.projetId).all<{
        id: string; nom: string; projet_id: string; projet: string; domaine: string | null; themes: string; statut: "actif" | "pause"; prochain_releve: number | null; questions: number; en_cours: number; alerte: string | null; google: number;
        releve: string | null; cree_le: number; termine_le: number | null; releve_statut: StatutReleve; motif: string | null; origine: "planifie" | "manuel"; prevues: number; recues: number;
      }>();
      const interne = session.role !== "client";
      const depuis = results.filter((l) => l.releve).map((l) => ({ c: l.id, r: l.releve, d: l.cree_le }));
      const { results: comptes } = await db.prepare(
        `SELECT p.client_id, p.moteur, COUNT(*) AS n, SUM(p.nomme) AS nomme, SUM(p.cite) AS cite
         FROM json_each(?1) j JOIN reponses p ON p.client_id = json_extract(j.value, '$.c') AND p.cree_le >= json_extract(j.value, '$.d')
         WHERE p.releve_id = json_extract(j.value, '$.r') GROUP BY 1, 2`,
      ).bind(JSON.stringify(depuis)).all<Compte & { client_id: string; moteur: MoteurId }>();
      // La dernière manche de chaque site, en une lecture. Un compte client ne la reçoit que si l'agence la lui montre.
      const { results: jeux } = await db.prepare(
        `SELECT c.id, m.bilan, m.par_moteur, o.cible, o.echeance, o.depart, o.cree_le, o.atteint_le,
           (SELECT COUNT(*) FROM missions x WHERE x.client_id = c.id AND x.statut = 'en_cours') AS en_cours, (SELECT COUNT(*) FROM missions x WHERE x.client_id = c.id AND x.statut = 'a_verifier') AS a_verifier
         FROM clients c CROSS JOIN manches m ON m.releve_id = (SELECT releve_id FROM manches WHERE client_id = c.id ORDER BY date DESC LIMIT 1) LEFT JOIN objectifs o ON o.client_id = c.id
         WHERE ?1 = 0 OR (c.projet_id = ?2 AND c.jeu_client = 1)`,
      ).bind(interne ? 0 : 1, session.projetId).all<{
        id: string; bilan: string; par_moteur: string; cible: number | null; echeance: number; depart: number; cree_le: number; atteint_le: number | null; en_cours: number; a_verifier: number;
      }>();
      const jeuDe = new Map(jeux.map((l): [string, ResumeJeu] => [l.id, {
        manche: JSON.parse(l.bilan) as Manche, parMoteur: JSON.parse(l.par_moteur) as ResumeJeu["parMoteur"],
        objectif: l.cible === null ? null : { cible: l.cible, echeance: l.echeance, depart: l.depart, cree: l.cree_le, atteint: l.atteint_le },
        missions: interne ? { enCours: l.en_cours, aVerifier: l.a_verifier } : null,
      }]));
      return results.map((l) => ({
        id: l.id, nom: l.nom, projet: { id: l.projet_id, nom: l.projet }, domaine: l.domaine, themes: JSON.parse(l.themes) as string[], statut: l.statut, prochain: l.prochain_releve, questions: l.questions, enCours: l.en_cours === 1,
        alerte: interne && l.alerte !== "annule" ? l.alerte : null,
        dernier: l.releve ? { id: l.releve, cree: l.cree_le, termine: l.termine_le, statut: l.releve_statut, motif: interne ? l.motif : null, origine: l.origine, prevues: l.prevues, recues: l.recues } : null,
        moteurs: Object.fromEntries(comptes.filter((k) => k.client_id === l.id).map(({ moteur, n, nomme, cite }) => [moteur, { n, nomme, cite }])),
        jeu: jeuDe.get(l.id) ?? null, google: l.google === 1,
      }));
    },
  }),

  route("POST", "/api/clients", {
    acces: AGENCE, tailleMax: 65_536,
    corps: objet({
      nom: { nom: "Nom du client", lire: texte(2, 80) },
      projetId: { nom: "Projet", lire: nullable(lireJeton(1, 64)), facultatif: true },
      domaines: { nom: "Site du client", lire: DOMAINES },
      ville: { nom: "Ville", lire: nullable(texte(1, 80)) },
      concurrents: { nom: "Concurrents", lire: liste(texte(2, 80), 0, CONCURRENTS_MAX) },
      questions: { nom: "Questions", lire: liste(texte(8, 400), 1, QUESTIONS_MAX) },
    }),
    async agir({ db, corps, maintenant, journal }) {
      const id = identifiant();
      const rythme = { frequence: "hebdomadaire", jour: 1, heure: 5, fuseau: "Europe/Paris" } as const;
      if (corps.projetId) await verifierProjet(db, corps.projetId);
      // Un projet créé avec son premier site en prend le nom.
      const projetId = corps.projetId ?? identifiant();
      await db.batch([
        ...(corps.projetId ? [] : [db.prepare("INSERT INTO projets (id, nom, cree_le) VALUES (?1, ?2, ?3)").bind(projetId, corps.nom, maintenant)]),
        db.prepare("INSERT INTO clients (id, nom, ville, prochain_releve, cree_le, projet_id, repetitions, a_classer) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, 1)")
          .bind(id, corps.nom, corps.ville, prochainReleve(rythme, maintenant), maintenant, projetId),
        insererMarque(db, id, true, { nom: corps.nom, variantes: [], domaines: corps.domaines, casse: false }, maintenant),
        insererConcurrents(db, id, sansDoublon(corps.concurrents).filter((nom) => nom.toLowerCase() !== corps.nom.toLowerCase()), maintenant + 1),
        insererQuestions(db, id, sansDoublon(corps.questions), null, maintenant),
        await journal("client_cree", corps.nom),
      ]);
      return { id };
    },
  }),

  route("GET", "/api/clients/:clientId", {
    acces: AGENCE,
    async agir({ db, param, maintenant }): Promise<FicheClient> {
      const id = param("clientId");
      const [fiches, marques, questions, depense] = await db.batch([
        db.prepare(FICHE).bind(id),
        db.prepare("SELECT * FROM marques WHERE client_id = ?1 ORDER BY est_client DESC, cree_le").bind(id),
        db.prepare("SELECT id, texte, theme, active FROM questions WHERE client_id = ?1 ORDER BY theme IS NULL, theme, cree_le, id").bind(id),
        db.prepare("SELECT COALESCE(SUM(cout_micro), 0) AS n FROM depenses WHERE mois = ?1 AND client_id = ?2").bind(moisDe(maintenant), id),
      ]);
      const f = fiches!.results[0] as LigneFiche | undefined;
      if (!f) throw introuvable();
      const { annonce: parReponse } = await estimations(db, await chargerReglages(db), maintenant);
      return {
        id: f.id, nom: f.nom, projet: { id: f.projet_id, nom: f.projet }, statut: f.statut, pays: f.pays, ville: f.ville, region: f.region, fuseau: f.fuseau,
        moteurs: JSON.parse(f.moteurs) as MoteurId[], frequence: f.frequence, jour: f.jour, heure: f.heure, repetitions: f.repetitions,
        plafond: f.plafond_micro === null ? null : f.plafond_micro / 1e6, prochain: f.prochain_releve,
        marques: (marques!.results as LigneMarque[]).map(versMarque),
        questions: (questions!.results as Array<{ id: string; texte: string; theme: string | null; active: number }>).map((q) => ({ ...q, active: q.active === 1 })),
        relecture: f.a_relire === 1, jeuClient: f.jeu_client === 1,
        couts: {
          parReponse: Object.fromEntries(MOTEURS.map((m) => [m, parReponse[m] / 1e6])) as Record<MoteurId, number>,
          ceMois: (depense!.results[0] as { n: number }).n / 1e6,
        },
      };
    },
  }),

  route("PATCH", "/api/clients/:clientId", {
    acces: AGENCE, corps: objet(FORME_CLIENT),
    async agir({ db, param, corps, session, maintenant, journal }) {
      const f = await db.prepare(FICHE).bind(param("clientId")).first<LigneFiche>();
      if (!f) throw introuvable();
      const frequence = corps.frequence ?? f.frequence;
      const n = {
        nom: corps.nom ?? f.nom, statut: corps.statut ?? f.statut, pays: corps.pays ?? f.pays,
        ville: corps.ville === undefined ? f.ville : corps.ville, region: corps.region === undefined ? f.region : corps.region,
        fuseau: corps.fuseau ?? f.fuseau, moteurs: corps.moteurs ? JSON.stringify(corps.moteurs) : f.moteurs,
        // Un jour du mois n'a pas de sens pour un rythme hebdomadaire : en changeant de rythme, on repart du lundi.
        frequence, jour: corps.jour ?? (frequence === "hebdomadaire" && f.jour > 7 ? 1 : f.jour), heure: corps.heure ?? f.heure, repetitions: corps.repetitions ?? f.repetitions,
        plafond: corps.plafond === undefined ? f.plafond_micro : corps.plafond === null ? null : Math.round(corps.plafond * 1e6),
        jeuClient: corps.jeuClient === undefined ? f.jeu_client : corps.jeuClient ? 1 : 0,
      };
      if (frequence === "hebdomadaire" && n.jour > 7) throw new Refus(422, "saisie", "Jour : un jour de la semaine, de 1 à 7");
      // Le budget appartient aux administrateurs, y compris client par client.
      if (n.plafond !== f.plafond_micro && session.role !== "admin") throw interdit();
      const prochain = n.statut === "actif" ? prochainReleve(n, maintenant) : null;
      const projetId = corps.projetId === undefined || corps.projetId === f.projet_id ? f.projet_id : await deplacer(db, f, corps.projetId, session.role === "admin", maintenant, journal);
      if (projetId !== f.projet_id && Object.keys(corps).length === 1) return { prochain };
      await db.batch([
        db.prepare(
          `UPDATE clients SET nom = ?2, statut = ?3, pays = ?4, ville = ?5, region = ?6, fuseau = ?7, moteurs = ?8, frequence = ?9, jour = ?10,
             heure = ?11, repetitions = ?12, plafond_micro = ?13, prochain_releve = ?14, jeu_client = ?15, version_donnees = version_donnees + 1 WHERE id = ?1`,
        ).bind(f.id, n.nom, n.statut, n.pays, n.ville, n.region, n.fuseau, n.moteurs, n.frequence, n.jour, n.heure, n.repetitions, n.plafond, prochain, n.jeuClient),
        // Un projet d'un seul site en garde le nom. À partir de deux, il porte le sien.
        db.prepare("UPDATE projets SET nom = ?2 WHERE id = ?1 AND nom = ?3 AND (SELECT COUNT(*) FROM clients WHERE projet_id = ?1) = 1").bind(projetId, n.nom, f.nom),
        await journal("client_modifie", n.nom),
      ]);
      return { prochain };
    },
  }),

  route("DELETE", "/api/clients/:clientId", {
    acces: ["admin"], confirmation: true,
    async agir({ db, param, journal }) {
      const f = await db.prepare("SELECT nom, projet_id FROM clients WHERE id = ?1").bind(param("clientId")).first<{ nom: string; projet_id: string }>();
      if (!f) throw introuvable();
      await db.batch([
        ...rattacherAcces(db, param("clientId")),
        db.prepare("DELETE FROM vues WHERE cle LIKE ?1 || ':%'").bind(param("clientId")),
        db.prepare("DELETE FROM clients WHERE id = ?1").bind(param("clientId")),
        oublierProjetVide(db, f.projet_id),
        await journal("client_supprime", f.nom),
      ]);
    },
  }),

  route("PATCH", "/api/projets/:projetId", {
    acces: AGENCE, corps: objet({ nom: { nom: "Nom du projet", lire: texte(2, 80) } }),
    async agir({ db, param, corps, journal }) {
      const { meta } = await db.prepare("UPDATE projets SET nom = ?2 WHERE id = ?1").bind(param("projetId"), corps.nom).run();
      if (meta.changes !== 1) throw introuvable();
      await (await journal("projet_renomme", corps.nom)).run();
    },
  }),

  // Marques : celle du client et celles de ses concurrents

  route("POST", "/api/clients/:clientId/marques", {
    acces: AGENCE, corps: objet(FORME_MARQUE),
    async agir({ db, param, corps, maintenant, journal }) {
      const id = param("clientId");
      const etat = await db.prepare("SELECT (SELECT COUNT(*) FROM marques WHERE client_id = c.id) AS n FROM clients c WHERE c.id = ?1").bind(id).first<{ n: number }>();
      if (!etat) throw introuvable();
      if (etat.n > CONCURRENTS_MAX) throw new Refus(409, "limite", `${CONCURRENTS_MAX} concurrents au maximum.`);
      await db.batch([insererMarque(db, id, false, corps, maintenant), ...demanderRelecture(db, id), await journal("concurrent_ajoute", corps.nom)]);
    },
  }),
  route("PATCH", "/api/clients/:clientId/marques/:marqueId", {
    acces: AGENCE, corps: objet(FORME_MARQUE),
    async agir({ db, param, corps, journal }) {
      const { meta } = await db.prepare("UPDATE marques SET nom = ?3, variantes = ?4, domaines = ?5, casse = ?6 WHERE id = ?2 AND client_id = ?1")
        .bind(param("clientId"), param("marqueId"), corps.nom, JSON.stringify([...new Set(corps.variantes)]), JSON.stringify([...new Set(corps.domaines)]), corps.casse ? 1 : 0).run();
      if (meta.changes !== 1) throw introuvable();
      await db.batch([...demanderRelecture(db, param("clientId")), await journal("marque_modifiee", corps.nom)]);
    },
  }),
  route("DELETE", "/api/clients/:clientId/marques/:marqueId", {
    acces: AGENCE,
    async agir({ db, param, journal }) {
      const ligne = await db.prepare("DELETE FROM marques WHERE id = ?2 AND client_id = ?1 AND est_client = 0 RETURNING nom, couleur")
        .bind(param("clientId"), param("marqueId")).first<{ nom: string; couleur: number | null }>();
      if (!ligne) throw introuvable();
      await db.batch([
        // La couleur libérée va au plus ancien concurrent qui n'en avait pas. Les autres gardent la leur.
        db.prepare(
          `UPDATE marques SET couleur = ?2 WHERE ?2 IS NOT NULL
             AND id = (SELECT id FROM marques WHERE client_id = ?1 AND est_client = 0 AND couleur IS NULL ORDER BY cree_le, id LIMIT 1)`,
        ).bind(param("clientId"), ligne.couleur),
        ...demanderRelecture(db, param("clientId")), await journal("concurrent_retire", ligne.nom),
      ]);
    },
  }),

  // Concurrents GEO : des noms relevés dans les réponses, que l'agence peut écarter ou remettre
  route("PATCH", "/api/clients/:clientId/concurrents-geo/:nomId", {
    acces: AGENCE, corps: objet({ ecarte: { nom: "Écarté", lire: booleen } }),
    async agir({ db, param, corps, maintenant, journal }) {
      const id = param("clientId");
      const ligne = await db.prepare("UPDATE concurrents_geo SET ecarte = ?3 WHERE id = ?2 AND client_id = ?1 RETURNING cle, nom")
        .bind(id, param("nomId"), corps.ecarte ? 1 : 0).first<{ cle: string; nom: string }>();
      if (!ligne) throw introuvable();
      await db.batch([
        // Un nom écarté d'office n'a pas été cherché dans les réponses où il n'est pas en gras : elles sont relues.
        ...(corps.ecarte ? [] : relireAvec(db, id, [ligne], maintenant)),
        marquerNouveau(db, id),
        await journal(corps.ecarte ? "concurrent_geo_ecarte" : "concurrent_geo_remis", ligne.nom),
      ]);
    },
  }),

  // Questions

  route("POST", "/api/clients/:clientId/questions", {
    acces: AGENCE, tailleMax: 65_536,
    corps: objet({
      textes: { nom: "Questions", lire: liste(texte(8, 400), 1, QUESTIONS_MAX) },
      theme: { nom: "Catégorie", lire: nullable(texte(1, 60)) },
    }),
    async agir({ db, param, corps, maintenant }) {
      const id = param("clientId");
      const existe = await db.prepare("SELECT 1 FROM clients WHERE id = ?1").bind(id).first();
      if (!existe) throw introuvable();
      const { results } = await db.prepare("SELECT texte FROM questions WHERE client_id = ?1").bind(id).all<{ texte: string }>();
      const connues = new Set(results.map((r) => r.texte.toLowerCase()));
      const nouvelles = sansDoublon(corps.textes).filter((t) => !connues.has(t.toLowerCase()));
      if (results.length + nouvelles.length > QUESTIONS_MAX) throw new Refus(409, "limite", `${QUESTIONS_MAX} questions au maximum par client.`);
      if (nouvelles.length > 0) await db.batch([insererQuestions(db, id, nouvelles, corps.theme, maintenant), marquerNouveau(db, id), ...(corps.theme === null ? [classerBientot(db, id)] : [])]);
      return { ajoutees: nouvelles.length };
    },
  }),
  route("PATCH", "/api/clients/:clientId/questions/:questionId", {
    acces: AGENCE,
    corps: objet({
      theme: { nom: "Catégorie", lire: nullable(texte(1, 60)), facultatif: true },
      active: { nom: "Suivie", lire: booleen, facultatif: true },
    }),
    async agir({ db, param, corps }) {
      // Le texte ne se modifie pas : l'historique d'une question ne vaut que pour sa formulation exacte.
      const { meta } = await db.prepare(
        `UPDATE questions SET active = COALESCE(?3, active), theme = CASE WHEN ?4 THEN ?5 ELSE theme END WHERE id = ?2 AND client_id = ?1`,
      ).bind(param("clientId"), param("questionId"), corps.active === undefined ? null : corps.active ? 1 : 0, corps.theme === undefined ? 0 : 1, corps.theme ?? null).run();
      if (meta.changes !== 1) throw introuvable();
      // L'arbitrage relirait des milliers de lignes pour écrire la même chose : ce réglage ne joue qu'au prochain relevé.
      await db.batch([marquerNouveau(db, param("clientId")), ...(corps.theme === null ? [classerBientot(db, param("clientId"))] : [])]);
    },
  }),
  route("DELETE", "/api/clients/:clientId/questions/:questionId", {
    acces: AGENCE,
    async agir({ db, param, journal }) {
      const [id, question] = [param("clientId"), param("questionId")];
      const ligne = await db.prepare("SELECT texte FROM questions WHERE id = ?2 AND client_id = ?1").bind(id, question).first<{ texte: string }>();
      if (!ligne) throw introuvable();
      const reponses = "(SELECT COUNT(*) FROM reponses p WHERE p.question_id = ?2 AND p.releve_id = releves.id)";
      await db.batch([
        // Les relevés oublient cette question, reçue ou attendue : sinon ils passeraient pour incomplets.
        db.prepare(
          `UPDATE releves SET recues = recues - ${reponses},
             prevues = prevues - ${reponses} - (SELECT COUNT(*) FROM taches t WHERE t.question_id = ?2 AND t.releve_id = releves.id)
           WHERE client_id = ?1 AND (id IN (SELECT releve_id FROM reponses WHERE question_id = ?2) OR id IN (SELECT releve_id FROM taches WHERE question_id = ?2))`,
        ).bind(id, question),
        db.prepare("DELETE FROM questions WHERE id = ?2 AND client_id = ?1").bind(id, question),
        arbitrerDeNouveau(db, id),
        await journal("question_supprimee", ligne.texte.slice(0, 120)),
      ]);
    },
  }),

  // Liens de partage

  route("GET", "/api/clients/:clientId/partages", {
    acces: AGENCE,
    async agir({ db, param, maintenant }): Promise<Partage[]> {
      const { results } = await db.prepare("SELECT id, cree_le, expire_le, cree_par, derniere_vue FROM partages WHERE client_id = ?1 AND expire_le > ?2 ORDER BY cree_le DESC")
        .bind(param("clientId"), maintenant).all<{ id: string; cree_le: number; expire_le: number; cree_par: string; derniere_vue: number | null }>();
      return results.map((l) => ({ id: l.id, cree: l.cree_le, expire: l.expire_le, par: l.cree_par, vue: l.derniere_vue }));
    },
  }),
  route("POST", "/api/clients/:clientId/partages", {
    acces: AGENCE, corps: objet({ jours: { nom: "Durée", lire: entier(1, 90) } }),
    async agir({ db, param, corps, session, maintenant, journal }) {
      const f = await db.prepare("SELECT nom, (SELECT COUNT(*) FROM partages WHERE client_id = c.id AND expire_le > ?2) AS n FROM clients c WHERE id = ?1")
        .bind(param("clientId"), maintenant).first<{ nom: string; n: number }>();
      if (!f) throw introuvable();
      if (f.n >= 20) throw new Refus(409, "limite", "Vingt liens actifs au maximum. Révoquez-en un d'abord.");
      const jeton = jetonAleatoire();
      await db.batch([
        db.prepare("INSERT INTO partages (id, empreinte, client_id, cree_par, cree_par_id, cree_le, expire_le) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
          .bind(identifiant(), await empreinte(jeton), param("clientId"), session.nom, session.utilisateurId, maintenant, maintenant + corps.jours * JOUR),
        await journal("partage_cree", f.nom),
      ]);
      // Seul moment où le jeton existe en clair : la base n'en garde que l'empreinte.
      return { jeton };
    },
  }),
  route("DELETE", "/api/clients/:clientId/partages/:partageId", {
    acces: AGENCE,
    async agir({ db, param, journal }) {
      const { meta } = await db.prepare("DELETE FROM partages WHERE id = ?2 AND client_id = ?1").bind(param("clientId"), param("partageId")).run();
      if (meta.changes !== 1) throw introuvable();
      await (await journal("partage_revoque")).run();
    },
  }),
];
