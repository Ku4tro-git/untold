// Équipe, réglages des moteurs, dépenses et journal.

import { moisDe, moisPrecedent, relevesParMois, type Frequence } from "../../commun/calendrier.ts";
import { MOTEURS, type MoteurId } from "../../commun/moteurs.ts";
import type { LigneJournal, Role, VueDepenses, VueEquipe, VueReglages } from "../../commun/types.ts";
import { cleDe, verifierCle } from "../moteurs/index.ts";
import { introuvable, Refus } from "../refus.ts";
import { tailleMax } from "../releves.ts";
import { chargerReglages, ecrireReglages, estimations } from "../reglages.ts";
import { ADMIN, AGENCE, route, type Route } from "../routeur.ts";
import { empreinte, identifiant, jetonAleatoire } from "../securite/jetons.ts";
import { booleen, choix, decimal, entier, jeton, nullable, objet, puis, texte } from "../valider.ts";

const JOUR = 86_400_000;

// Le nom du modèle entre dans l'adresse appelée chez Google : seuls ces caractères sont admis.
const MODELE = puis(texte(3, 60), (v) => (/^[a-z0-9][a-z0-9.-]*$/.test(v) ? v : null), "lettres minuscules, chiffres, points et tirets");
const MONTANT = decimal(0, 10_000);
/** Un prix de jeton nul ferait croire à des appels gratuits et désarmerait le plafond. */
const PRIX = decimal(0.001, 10_000);

const REGLAGE_MOTEUR = objet({
  modele: { nom: "Modèle", lire: MODELE },
  entree: { nom: "Prix des jetons lus", lire: PRIX },
  sortie: { nom: "Prix des jetons écrits", lire: PRIX },
  recherche: { nom: "Prix des recherches", lire: MONTANT },
  offertes: { nom: "Recherches offertes", lire: entier(0, 1_000_000) },
  rechercheWeb: { nom: "Recherche web", lire: booleen },
  recherchesMax: { nom: "Recherches par réponse", lire: entier(1, 10) },
});

/** Garde au moins un administrateur actif : sans lui, plus personne ne pourrait gérer l'application. */
const RESTE_UN_ADMIN = `(role <> 'admin' OR desactive_le IS NOT NULL
  OR (SELECT COUNT(*) FROM utilisateurs WHERE role = 'admin' AND desactive_le IS NULL) > 1)`;

async function verifierCompte(db: D1Database, id: string): Promise<void> {
  if (!(await db.prepare("SELECT 1 FROM utilisateurs WHERE id = ?1").bind(id).first())) throw introuvable();
}

export const routesAgence: Route[] = [
  // Équipe

  route("GET", "/api/equipe", {
    acces: ADMIN,
    async agir({ db, session, maintenant }): Promise<VueEquipe> {
      const [comptes, invitations] = await db.batch([
        db.prepare(
          `SELECT u.id, u.nom, u.email, u.role, u.desactive_le, j.nom AS client, u.verif IS NOT NULL AS mdp, u.vu_le AS vu,
             (SELECT COUNT(*) FROM cles_acces k WHERE k.utilisateur_id = u.id) AS cles
           FROM utilisateurs u LEFT JOIN clients c ON c.id = u.client_id LEFT JOIN projets j ON j.id = c.projet_id ORDER BY u.role, u.nom COLLATE NOCASE`),
        db.prepare(
          `SELECT i.id, i.nom, i.role, i.expire_le, i.cree_par, i.utilisateur_id IS NOT NULL AS mdp, j.nom AS client FROM invitations i LEFT JOIN clients c ON c.id = i.client_id LEFT JOIN projets j ON j.id = c.projet_id
           WHERE i.utilisee_le IS NULL AND i.expire_le > ?1 ORDER BY i.cree_le DESC`).bind(maintenant),
      ]);
      return {
        comptes: (comptes!.results as Array<{ id: string; nom: string; email: string | null; role: Role; desactive_le: number | null; client: string | null; mdp: number; cles: number; vu: number | null }>)
          .map((l) => ({
            id: l.id, nom: l.nom, email: l.email, role: l.role, client: l.client, actif: l.desactive_le === null, motDePasse: l.mdp === 1, cles: l.cles, vu: l.vu,
            moi: l.id === session.utilisateurId,
          })),
        invitations: (invitations!.results as Array<{ id: string; nom: string; role: Role; expire_le: number; cree_par: string; mdp: number; client: string | null }>)
          .map((l) => ({ id: l.id, nom: l.nom, role: l.role, client: l.client, motDePasse: l.mdp === 1, expire: l.expire_le, par: l.cree_par })),
      };
    },
  }),
  route("POST", "/api/equipe/invitations", {
    acces: ADMIN, confirmation: true,
    corps: objet({
      nom: { nom: "Nom", lire: texte(2, 60) },
      role: { nom: "Rôle", lire: choix(["admin", "membre", "client"]) },
      projetId: { nom: "Projet", lire: nullable(jeton(1, 64)) },
    }),
    async agir({ db, corps, session, maintenant, journal }) {
      if ((corps.role === "client") !== (corps.projetId !== null)) throw new Refus(422, "saisie", "Choisissez le projet que ce compte pourra consulter.");
      if (corps.projetId && !(await db.prepare("SELECT 1 FROM projets WHERE id = ?1").bind(corps.projetId).first())) throw introuvable();
      const brut = jetonAleatoire();
      // Un accès client est attaché au premier site de son projet, lu en écrivant : un site déplacé entre-temps ne l'emporte pas ailleurs.
      const [creee] = await db.batch([
        db.prepare(
          `INSERT INTO invitations (id, empreinte, nom, role, client_id, cree_par, cree_par_id, cree_le, expire_le)
           SELECT ?1, ?2, ?3, ?4, c.id, ?6, ?7, ?8, ?9 FROM (SELECT 1) LEFT JOIN (SELECT id FROM clients WHERE projet_id = ?5 ORDER BY cree_le, id LIMIT 1) c WHERE ?5 IS NULL OR c.id IS NOT NULL`,
        ).bind(identifiant(), await empreinte(brut), corps.nom, corps.role, corps.projetId, session.nom, session.utilisateurId, maintenant, maintenant + 3 * JOUR),
        await journal("invitation_creee", corps.nom),
      ]);
      if (creee!.meta.changes !== 1) throw introuvable();
      return { jeton: brut };
    },
  }),
  route("DELETE", "/api/equipe/invitations/:invitationId", {
    acces: ADMIN,
    async agir({ db, param, journal }) {
      const ligne = await db.prepare("DELETE FROM invitations WHERE id = ?1 AND utilisee_le IS NULL RETURNING nom").bind(param("invitationId")).first<{ nom: string }>();
      if (!ligne) throw introuvable();
      await (await journal("invitation_annulee", ligne.nom)).run();
    },
  }),
  // Mot de passe oublié : l'administrateur transmet un lien, il ne choisit ni ne voit jamais le nouveau.
  route("POST", "/api/equipe/:compteId/mot-de-passe", {
    acces: ADMIN, confirmation: true,
    async agir({ db, param, session, maintenant, journal }) {
      const compte = await db.prepare("SELECT id, nom, role, client_id FROM utilisateurs WHERE id = ?1 AND desactive_le IS NULL")
        .bind(param("compteId")).first<{ id: string; nom: string; role: Role; client_id: string | null }>();
      if (!compte) throw introuvable();
      const brut = jetonAleatoire();
      await db.batch([
        db.prepare("DELETE FROM invitations WHERE utilisateur_id = ?1 AND utilisee_le IS NULL").bind(compte.id),
        db.prepare("INSERT INTO invitations (id, empreinte, nom, role, client_id, cree_par, cree_par_id, cree_le, expire_le, utilisateur_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)")
          .bind(identifiant(), await empreinte(brut), compte.nom, compte.role, compte.client_id, session.nom, session.utilisateurId, maintenant, maintenant + JOUR, compte.id),
        await journal("lien_mot_de_passe", compte.nom),
      ]);
      return { jeton: brut };
    },
  }),
  route("PATCH", "/api/equipe/:compteId", {
    acces: ADMIN, confirmation: true, corps: objet({ actif: { nom: "Actif", lire: booleen } }),
    async agir({ db, param, corps, maintenant, journal }) {
      const id = param("compteId");
      await verifierCompte(db, id);
      const ligne = corps.actif
        ? await db.prepare("UPDATE utilisateurs SET desactive_le = NULL WHERE id = ?1 RETURNING nom").bind(id).first<{ nom: string }>()
        : await db.prepare(`UPDATE utilisateurs SET desactive_le = ?2 WHERE id = ?1 AND ${RESTE_UN_ADMIN} RETURNING nom`).bind(id, maintenant).first<{ nom: string }>();
      if (!ligne) throw new Refus(409, "dernier_admin", "Il faut garder au moins un administrateur actif.");
      // Couper l'accès ferme aussi les portes que ce compte a laissées ouvertes : ses sessions, les
      // invitations qu'il a créées et ses liens de partage. Une suppression les emporte de la même façon.
      const fermer = corps.actif ? [] : [
        db.prepare("DELETE FROM sessions WHERE utilisateur_id = ?1").bind(id),
        db.prepare("DELETE FROM invitations WHERE (cree_par_id = ?1 OR utilisateur_id = ?1) AND utilisee_le IS NULL").bind(id),
        db.prepare("DELETE FROM partages WHERE cree_par_id = ?1").bind(id),
      ];
      await db.batch([...fermer, await journal(corps.actif ? "compte_reactive" : "compte_desactive", ligne.nom)]);
    },
  }),
  route("DELETE", "/api/equipe/:compteId", {
    acces: ADMIN, confirmation: true,
    async agir({ db, param, journal }) {
      await verifierCompte(db, param("compteId"));
      const ligne = await db.prepare(`DELETE FROM utilisateurs WHERE id = ?1 AND ${RESTE_UN_ADMIN} RETURNING nom`).bind(param("compteId")).first<{ nom: string }>();
      if (!ligne) throw new Refus(409, "dernier_admin", "Il faut garder au moins un administrateur actif.");
      await (await journal("compte_supprime", ligne.nom)).run();
    },
  }),

  // Réglages

  route("GET", "/api/reglages", {
    acces: ADMIN,
    async agir({ env, db }): Promise<VueReglages> {
      const reglages = await chargerReglages(db);
      const { results, meta } = await db.prepare("SELECT COUNT(*) AS n FROM reponses").all<{ n: number }>();
      return {
        ...reglages,
        // Une clé n'est jamais renvoyée, même en partie : on dit seulement si elle existe.
        cles: { chatgpt: cleDe(env, "chatgpt") !== null, gemini: cleDe(env, "gemini") !== null, claude: cleDe(env, "claude") !== null },
        base: { octets: meta.size_after, maximum: tailleMax(env), reponses: results[0]?.n ?? 0 },
      };
    },
  }),
  route("PATCH", "/api/reglages", {
    acces: ADMIN, confirmation: true,
    corps: objet({
      agence: { nom: "Nom de l'agence", lire: puis(nullable(texte(1, 80)), (v) => v ?? "", "texte attendu"), facultatif: true },
      plafond: { nom: "Plafond mensuel", lire: decimal(0, 100_000), facultatif: true },
      retention: { nom: "Conservation", lire: entier(30, 730), facultatif: true },
      sentiment: { nom: "Analyse de sentiment", lire: booleen, facultatif: true },
      moteurs: {
        nom: "Moteurs", facultatif: true,
        lire: objet({
          chatgpt: { nom: "ChatGPT", lire: REGLAGE_MOTEUR, facultatif: true },
          gemini: { nom: "Gemini", lire: REGLAGE_MOTEUR, facultatif: true },
          claude: { nom: "Claude", lire: REGLAGE_MOTEUR, facultatif: true },
        }),
      },
    }),
    async agir({ db, corps, journal }) {
      const actuels = await chargerReglages(db);
      const { moteurs, ...reste } = corps;
      const nouveaux = { ...actuels, ...reste, moteurs: { ...actuels.moteurs, ...moteurs } };
      await db.batch([ecrireReglages(db, nouveaux), await journal("reglages_modifies", Object.keys(corps).join(", "))]);
    },
  }),
  route("POST", "/api/reglages/cles/:moteur", {
    acces: ADMIN, sensible: true,
    async agir({ env, param }) {
      const moteur = choix(MOTEURS)(param("moteur"), "Moteur");
      const cle = cleDe(env, moteur);
      return cle ? verifierCle(moteur, cle) : { valide: false, code: "cle_refusee" };
    },
  }),

  // Dépenses

  route("GET", "/api/depenses", {
    acces: AGENCE,
    async agir({ db, url, maintenant }): Promise<VueDepenses> {
      const courant = moisDe(maintenant);
      const mois = puis(texte(7, 7), (v) => (/^20\d\d-(0[1-9]|1[0-2])$/.test(v) ? v : null), "mois non reconnu")(url.searchParams.get("mois") ?? courant, "Mois");
      const reglages = await chargerReglages(db);
      const { annonce: parReponse } = await estimations(db, reglages, maintenant);
      let ancien = courant;
      for (let i = 0; i < 5; i++) ancien = moisPrecedent(ancien);
      const [lignes, historique, clients] = await db.batch([
        db.prepare(
          `SELECT d.client_id, c.nom AS client, d.moteur, SUM(d.appels) AS appels, SUM(d.recherches) AS recherches, SUM(d.cout_micro) AS cout_micro
           FROM depenses d LEFT JOIN clients c ON c.id = d.client_id WHERE d.mois = ?1 GROUP BY d.client_id, d.moteur ORDER BY 6 DESC`).bind(mois),
        db.prepare("SELECT mois, SUM(cout_micro) AS cout FROM depenses WHERE mois >= ?1 GROUP BY mois ORDER BY mois").bind(ancien),
        db.prepare(
          `SELECT c.moteurs, c.repetitions, c.frequence, (SELECT COUNT(*) FROM questions q WHERE q.client_id = c.id AND q.active = 1) AS questions
           FROM clients c WHERE c.statut = 'actif'`),
      ]);
      const lues = lignes!.results as Array<{ client_id: string; client: string | null; moteur: MoteurId; appels: number; recherches: number; cout_micro: number }>;
      const prevu = (clients!.results as Array<{ moteurs: string; repetitions: number; frequence: Frequence; questions: number }>).reduce((total, c) =>
        total + (JSON.parse(c.moteurs) as MoteurId[]).filter((m) => reglages.moteurs[m]).reduce((t, m) => t + parReponse[m], 0) * c.questions * c.repetitions * relevesParMois(c.frequence), 0);
      return {
        mois, plafond: reglages.plafond, prevu: prevu / 1e6, total: lues.reduce((t, l) => t + l.cout_micro, 0) / 1e6,
        lignes: lues.map((l) => ({ clientId: l.client_id, client: l.client, moteur: l.moteur, appels: l.appels, recherches: l.recherches, cout: l.cout_micro / 1e6 })),
        historique: (historique!.results as Array<{ mois: string; cout: number }>).map((l) => ({ mois: l.mois, cout: l.cout / 1e6 })),
      };
    },
  }),

  // Journal

  route("GET", "/api/journal", {
    acces: ADMIN,
    async agir({ db, url }): Promise<{ lignes: LigneJournal[]; suite: number | null }> {
      const avant = entier(0, Number.MAX_SAFE_INTEGER)(Number(url.searchParams.get("avant") ?? 0), "Position");
      const { results } = await db.prepare("SELECT id, cree_le, auteur, action, cible, origine FROM journal WHERE ?1 = 0 OR id < ?1 ORDER BY id DESC LIMIT 51")
        .bind(avant).all<{ id: number; cree_le: number; auteur: string; action: string; cible: string | null; origine: string | null }>();
      const lignes = results.slice(0, 50);
      return {
        lignes: lignes.map((l) => ({ id: l.id, date: l.cree_le, auteur: l.auteur, action: l.action, cible: l.cible, origine: l.origine })),
        suite: results.length > 50 ? lignes.at(-1)!.id : null,
      };
    },
  }),
];
