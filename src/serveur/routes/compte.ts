// Création de compte, connexion, confirmation d'identité et gestion de son propre accès.

import type { Moi, VueCompte } from "../../commun/types.ts";
import { Refus } from "../refus.ts";
import { route, type Contexte, type Route } from "../routeur.ts";
import { empreinte, identifiant, memeSecret } from "../securite/jetons.ts";
import { CHOIX, empreinteMotDePasse, fuitesConnues, selDe, verifierMotDePasse } from "../securite/motsdepasse.ts";
import {
  ajouterCle, empreinteCode, enregistrerCodes, nouveauxCodes, proposerConnexion, proposerInscription, verifierConnexion, verifierInscription,
} from "../securite/passkeys.ts";
import { DUREE_CONFIRMATION, ouvrirSession, type Role, type Session } from "../securite/sessions.ts";
import { email, jeton, nullable, objet, opaque, puis, texte } from "../valider.ts";

const EMAIL = { nom: "Adresse e-mail", lire: email } as const;
const PREUVE = { nom: "Mot de passe", lire: jeton(43, 43) } as const;
const REPONSE = { nom: "Clé d'accès", lire: opaque(12_000) } as const;
const DEFI = { nom: "Défi", lire: puis(texte(60, 800), (v) => (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(v) ? v : null), "valeur non reconnue") } as const;

// Même réponse dans tous les cas : un visiteur n'apprend pas si une installation est possible.
const installationRefusee = (): Refus => new Refus(403, "installation", "Code refusé ou déjà utilisé.");
const invitationRefusee = (): Refus => new Refus(404, "invitation", "Ce lien a expiré ou a déjà servi. Demandez-en un nouveau.");
const adressePrise = (): Refus => new Refus(409, "email", "Un compte utilise déjà cette adresse.");

type Invitation = { id: string; nom: string; role: Role; client: string | null; utilisateur_id: string | null; email: string | null };

async function lireInvitation({ db, maintenant }: Contexte, brut: string): Promise<Invitation> {
  const invitation = await db.prepare(
    `SELECT i.id, i.nom, i.role, j.nom AS client, i.utilisateur_id, u.email
     FROM invitations i LEFT JOIN clients c ON c.id = i.client_id LEFT JOIN projets j ON j.id = c.projet_id LEFT JOIN utilisateurs u ON u.id = i.utilisateur_id
     WHERE i.empreinte = ?1 AND i.utilisee_le IS NULL AND i.expire_le > ?2 AND u.desactive_le IS NULL`,
  ).bind(await empreinte(brut), maintenant).first<Invitation>();
  if (!invitation) throw invitationRefusee();
  return invitation;
}

/** Ouvre une session complète, liée à la clé de ce navigateur. Son jeton n'est montré qu'ici. */
async function connecter(c: Contexte, utilisateurId: string, avant: D1PreparedStatement[], donnees: object = {}): Promise<object> {
  const session = await ouvrirSession(c.env, c.requete, utilisateurId, false, c.cle, c.maintenant);
  await c.db.batch([...avant, c.db.prepare("UPDATE utilisateurs SET vu_le = ?1 WHERE id = ?2").bind(c.maintenant, utilisateurId), session.requete]);
  return { session: session.jeton, ...donnees };
}

/**
 * Crée un compte, ses codes et sa session en une seule transaction. `creer` n'insère le compte que si
 * la place est encore libre. Sinon les codes, qui ont besoin de lui, sont refusés par la base et rien
 * n'est écrit : jamais deux comptes pour un seul lien ou un seul code.
 */
async function creerCompte(c: Contexte, id: string, nom: string, action: string, creer: D1PreparedStatement[], refus: () => Refus): Promise<object> {
  const codes = nouveauxCodes();
  try {
    return await connecter(c, id, [
      ...creer, ...(await enregistrerCodes(c.env, id, codes)), await c.journal(action, action === "installation" ? null : nom, nom),
    ], { codes });
  } catch (erreur) {
    if (/utilisateurs\.email/.test(String(erreur))) throw adressePrise();
    if (/FOREIGN KEY|codes_installation/i.test(String(erreur))) throw refus();
    throw erreur;
  }
}

/**
 * Une session ouverte avec un code de secours sert précisément à retrouver un accès. Une session
 * ordinaire doit avoir confirmé son identité il y a peu : un ordinateur laissé ouvert ne suffit pas.
 */
function exigerConfirmation(session: Session, maintenant: number): void {
  if (!session.restreinte && maintenant - session.confirmeeLe > DUREE_CONFIRMATION) {
    throw new Refus(403, "confirmation", "Confirmez votre identité pour continuer.");
  }
}

const TOUS_COMPLETS = ["admin", "membre", "client"] as const;

export const routesCompte: Route[] = [
  // Création de compte

  route("POST", "/api/installation", {
    acces: "public", preuve: true, sensible: true,
    corps: objet({ code: { nom: "Code d'installation", lire: texte(1, 200) }, nom: { nom: "Nom", lire: texte(2, 60) }, email: EMAIL, ...CHOIX }),
    async agir(c) {
      const { env, db, corps, maintenant } = c;
      const attendu = env.CODE_INSTALLATION ?? "";
      const marque = await empreinte(corps.code);
      const servi = await db.prepare("SELECT 1 FROM codes_installation WHERE empreinte = ?1").bind(marque).first();
      if (servi || attendu.length < 24 || !(await memeSecret(corps.code, attendu))) throw installationRefusee();
      const id = identifiant();
      return creerCompte(c, id, corps.nom, "installation", [
        db.prepare("INSERT INTO codes_installation (empreinte, utilise_le) VALUES (?1, ?2)").bind(marque, maintenant),
        db.prepare("INSERT INTO utilisateurs (id, nom, role, email, sel, verif, cree_le) VALUES (?1, ?2, 'admin', ?3, ?4, ?5, ?6)")
          .bind(id, corps.nom, corps.email, corps.sel, await empreinteMotDePasse(env, corps.preuve), maintenant),
      ], installationRefusee);
    },
  }),
  route("POST", "/api/invitation", {
    acces: "public", sensible: true,
    corps: objet({ jeton: { nom: "Invitation", lire: jeton(43, 43) } }),
    async agir(c) {
      const { nom, role, client, utilisateur_id, email: adresse } = await lireInvitation(c, c.corps.jeton);
      return { nom, role, client, email: adresse, motDePasse: utilisateur_id !== null };
    },
  }),
  route("POST", "/api/invitation/accepter", {
    acces: "public", preuve: true, sensible: true,
    corps: objet({ jeton: { nom: "Invitation", lire: jeton(43, 43) }, email: { nom: "Adresse e-mail", lire: nullable(email) }, ...CHOIX }),
    async agir(c) {
      const { env, db, corps, maintenant } = c;
      const invitation = await lireInvitation(c, corps.jeton);
      const verif = await empreinteMotDePasse(env, corps.preuve);
      if (invitation.utilisateur_id) {
        // Le lien est brûlé d'abord, en une instruction : deux ouvertures simultanées n'en servent qu'une.
        const { meta } = await db.prepare("UPDATE invitations SET utilisee_le = ?1 WHERE id = ?2 AND utilisee_le IS NULL").bind(maintenant, invitation.id).run();
        if (meta.changes !== 1) throw invitationRefusee();
        // Le compte repart de zéro : un intrus a pu y laisser une clé d'accès ou relever les codes.
        const codes = nouveauxCodes();
        return connecter(c, invitation.utilisateur_id, [
          db.prepare("UPDATE utilisateurs SET sel = ?1, verif = ?2 WHERE id = ?3").bind(corps.sel, verif, invitation.utilisateur_id),
          db.prepare("DELETE FROM sessions WHERE utilisateur_id = ?1").bind(invitation.utilisateur_id),
          db.prepare("DELETE FROM cles_acces WHERE utilisateur_id = ?1").bind(invitation.utilisateur_id),
          ...(await enregistrerCodes(env, invitation.utilisateur_id, codes)),
          await c.journal("mot_de_passe_change", null, invitation.nom),
        ], { codes });
      }
      if (!corps.email) throw new Refus(422, "saisie", "Adresse e-mail : champ à remplir");
      const id = identifiant();
      return creerCompte(c, id, invitation.nom, "compte_cree", [
        db.prepare(
          `INSERT INTO utilisateurs (id, nom, role, client_id, email, sel, verif, cree_le)
           SELECT ?1, nom, role, client_id, ?4, ?5, ?6, ?2 FROM invitations WHERE id = ?3 AND utilisee_le IS NULL AND expire_le > ?2`,
        ).bind(id, maintenant, invitation.id, corps.email, corps.sel, verif),
        db.prepare("UPDATE invitations SET utilisee_le = ?1 WHERE id = ?2 AND utilisee_le IS NULL").bind(maintenant, invitation.id),
      ], invitationRefusee);
    },
  }),
  route("POST", "/api/mot-de-passe/fuites", {
    acces: "public", sensible: true,
    corps: objet({ debut: { nom: "Début d'empreinte", lire: puis(texte(5, 5), (v) => (/^[0-9A-F]{5}$/.test(v) ? v : null), "valeur non reconnue") } }),
    agir: async ({ corps }) => ({ suites: await fuitesConnues(corps.debut) }),
  }),

  // Connexion

  route("POST", "/api/connexion/sel", {
    acces: "public", sensible: true, corps: objet({ email: EMAIL }),
    agir: async ({ env, corps }) => ({ sel: await selDe(env, corps.email) }),
  }),
  route("POST", "/api/connexion/mot-de-passe", {
    acces: "public", preuve: true, sensible: true, corps: objet({ email: EMAIL, preuve: PREUVE }),
    async agir(c) {
      const { id, nom, oublier } = await verifierMotDePasse(c, c.corps.email, c.corps.preuve);
      return connecter(c, id, [...oublier, await c.journal("connexion", null, nom)]);
    },
  }),
  route("POST", "/api/connexion/options", { acces: "public", preuve: true, sensible: true, agir: (c) => proposerConnexion(c, "connexion", "", []) }),
  route("POST", "/api/connexion/verifier", {
    acces: "public", preuve: true, sensible: true, corps: objet({ defi: DEFI, reponse: REPONSE }),
    async agir(c) {
      const { utilisateurId, nom, majCle } = await verifierConnexion(c, "connexion", "", c.corps.defi, c.corps.reponse);
      return connecter(c, utilisateurId, [majCle, await c.journal("connexion", null, nom)]);
    },
  }),
  route("POST", "/api/connexion/secours", {
    acces: "public", preuve: true, sensible: true,
    corps: objet({ code: { nom: "Code de secours", lire: texte(16, 40) } }),
    async agir({ env, db, requete, cle, corps, maintenant, journal }) {
      const ligne = await db.prepare(
        `UPDATE codes_secours SET utilise_le = ?1 WHERE empreinte = ?2 AND utilise_le IS NULL
           AND utilisateur_id IN (SELECT id FROM utilisateurs WHERE desactive_le IS NULL)
         RETURNING utilisateur_id, (SELECT nom FROM utilisateurs WHERE id = utilisateur_id) AS nom`,
      ).bind(maintenant, await empreinteCode(env, corps.code)).first<{ utilisateur_id: string; nom: string }>();
      if (!ligne) throw new Refus(403, "secours", "Code non reconnu ou déjà utilisé.");
      const session = await ouvrirSession(env, requete, ligne.utilisateur_id, true, cle, maintenant);
      await db.batch([session.requete, await journal("connexion_secours", null, ligne.nom)]);
      return { session: session.jeton };
    },
  }),
  route("POST", "/api/deconnexion", {
    acces: "session",
    async agir({ db, session }) { await db.prepare("DELETE FROM sessions WHERE empreinte = ?1").bind(session.empreinte).run(); },
  }),

  route("GET", "/api/moi", {
    acces: "session",
    async agir({ db, session: s }): Promise<Moi> {
      const moyens = await db.prepare("SELECT verif IS NOT NULL AS mdp, (SELECT COUNT(*) FROM cles_acces WHERE utilisateur_id = ?1) AS cles FROM utilisateurs WHERE id = ?1")
        .bind(s.utilisateurId).first<{ mdp: number; cles: number }>();
      return { nom: s.nom, email: s.email, role: s.role, clientId: s.clientId, restreinte: s.restreinte, motDePasse: moyens?.mdp === 1, cles: moyens?.cles ?? 0 };
    },
  }),

  // Confirmation d'identité avant une action sensible

  route("POST", "/api/confirmation/mot-de-passe", {
    acces: TOUS_COMPLETS, sensible: true, corps: objet({ preuve: PREUVE }),
    async agir(c) {
      const { oublier } = await verifierMotDePasse(c, c.session.email ?? "", c.corps.preuve, "Mot de passe incorrect.");
      await c.db.batch([...oublier, c.db.prepare("UPDATE sessions SET confirmee_le = ?1 WHERE empreinte = ?2").bind(c.maintenant, c.session.empreinte)]);
    },
  }),
  route("POST", "/api/confirmation/options", {
    acces: TOUS_COMPLETS, sensible: true,
    async agir(c) {
      const { results } = await c.db.prepare("SELECT id FROM cles_acces WHERE utilisateur_id = ?1").bind(c.session.utilisateurId).all<{ id: string }>();
      return proposerConnexion(c, "confirmation", c.session.utilisateurId, results.map((r) => r.id));
    },
  }),
  route("POST", "/api/confirmation/verifier", {
    acces: TOUS_COMPLETS, sensible: true, corps: objet({ defi: DEFI, reponse: REPONSE }),
    async agir(c) {
      const { majCle } = await verifierConnexion(c, "confirmation", c.session.utilisateurId, c.corps.defi, c.corps.reponse);
      await c.db.batch([majCle, c.db.prepare("UPDATE sessions SET confirmee_le = ?1 WHERE empreinte = ?2").bind(c.maintenant, c.session.empreinte)]);
    },
  }),

  // Son propre compte

  route("GET", "/api/compte", {
    acces: TOUS_COMPLETS,
    async agir({ db, session, maintenant }): Promise<VueCompte> {
      const [cles, sessions, codes, compte] = await db.batch([
        db.prepare("SELECT id, nom, cree_le, utilisee_le, synchronisee FROM cles_acces WHERE utilisateur_id = ?1 ORDER BY cree_le").bind(session.utilisateurId),
        db.prepare("SELECT id, appareil, vue_le FROM sessions WHERE utilisateur_id = ?1 AND expire_le > ?2 ORDER BY vue_le DESC LIMIT 20").bind(session.utilisateurId, maintenant),
        db.prepare("SELECT COUNT(*) AS n FROM codes_secours WHERE utilisateur_id = ?1 AND utilise_le IS NULL").bind(session.utilisateurId),
        db.prepare("SELECT verif IS NOT NULL AS mdp FROM utilisateurs WHERE id = ?1").bind(session.utilisateurId),
      ]);
      return {
        nom: session.nom, email: session.email, role: session.role, motDePasse: (compte!.results[0] as { mdp: number }).mdp === 1,
        cles: (cles!.results as Array<{ id: string; nom: string; cree_le: number; utilisee_le: number | null; synchronisee: number }>)
          .map((l) => ({ id: l.id, nom: l.nom, cree: l.cree_le, utilisee: l.utilisee_le, synchronisee: l.synchronisee === 1 })),
        sessions: (sessions!.results as Array<{ id: string; appareil: string; vue_le: number }>)
          .map((l) => ({ id: l.id, appareil: l.appareil, vue: l.vue_le, actuelle: l.id === session.id })),
        codes: (codes!.results[0] as { n: number }).n,
      };
    },
  }),
  route("PATCH", "/api/compte", {
    acces: TOUS_COMPLETS, confirmation: true, sensible: true, corps: objet({ email: EMAIL }),
    async agir({ db, session, corps, journal }) {
      try {
        await db.batch([db.prepare("UPDATE utilisateurs SET email = ?1 WHERE id = ?2").bind(corps.email, session.utilisateurId), await journal("adresse_changee")]);
      } catch (erreur) {
        if (/utilisateurs\.email/.test(String(erreur))) throw adressePrise();
        throw erreur;
      }
    },
  }),
  route("POST", "/api/compte/mot-de-passe", {
    acces: "session", sensible: true, corps: objet(CHOIX),
    async agir(c) {
      const { env, db, session, corps, maintenant } = c;
      exigerConfirmation(session, maintenant);
      const changer = [
        db.prepare("UPDATE utilisateurs SET sel = ?1, verif = ?2 WHERE id = ?3").bind(corps.sel, await empreinteMotDePasse(env, corps.preuve), session.utilisateurId),
        await c.journal("mot_de_passe_change"),
        // Un mot de passe changé l'est souvent parce que l'ancien a pu être vu : les autres sessions se ferment.
        db.prepare("DELETE FROM sessions WHERE utilisateur_id = ?1 AND (?2 = 1 OR empreinte <> ?3)").bind(session.utilisateurId, session.restreinte ? 1 : 0, session.empreinte),
      ];
      if (session.restreinte) return connecter(c, session.utilisateurId, changer);
      return void (await db.batch(changer));
    },
  }),
  route("DELETE", "/api/compte/mot-de-passe", {
    acces: TOUS_COMPLETS, confirmation: true,
    async agir({ db, session, journal }) {
      const { meta } = await db.prepare(
        `UPDATE utilisateurs SET sel = NULL, verif = NULL WHERE id = ?1 AND verif IS NOT NULL AND EXISTS (SELECT 1 FROM cles_acces WHERE utilisateur_id = ?1)`,
      ).bind(session.utilisateurId).run();
      if (meta.changes !== 1) throw new Refus(409, "dernier_acces", "Ajoutez d'abord une clé d'accès : sans mot de passe, elle devient votre seule entrée.");
      await (await journal("mot_de_passe_retire")).run();
    },
  }),
  route("POST", "/api/compte/cles/options", {
    acces: "session", sensible: true,
    async agir(c) {
      const { db, session } = c;
      exigerConfirmation(session, c.maintenant);
      const { results } = await db.prepare("SELECT id FROM cles_acces WHERE utilisateur_id = ?1").bind(session.utilisateurId).all<{ id: string }>();
      // Après un code de secours, la limite ne joue pas : elle enfermerait dehors une personne qui a dix clés.
      if (results.length >= 10 && !session.restreinte) throw new Refus(409, "limite", "Dix clés d'accès au maximum. Retirez-en une d'abord.");
      return proposerInscription(c, { id: session.utilisateurId, nom: session.nom, email: session.email }, results.map((r) => r.id));
    },
  }),
  route("POST", "/api/compte/cles/verifier", {
    acces: "session", sensible: true,
    corps: objet({ appareil: { nom: "Nom de l'appareil", lire: texte(1, 40) }, defi: DEFI, reponse: REPONSE }),
    async agir(c) {
      const { env, db, session, corps, maintenant } = c;
      exigerConfirmation(session, maintenant);
      const cle = await verifierInscription(c, session.utilisateurId, corps.defi, corps.reponse);
      const ajout = [ajouterCle(env, cle, session.utilisateurId, corps.appareil, maintenant), await c.journal("cle_ajoutee", corps.appareil)];
      if (!session.restreinte) return void (await db.batch(ajout));
      // Fin de la récupération : la session de l'appareil perdu se ferme avec toutes les autres.
      return connecter(c, session.utilisateurId, [...ajout, db.prepare("DELETE FROM sessions WHERE utilisateur_id = ?1").bind(session.utilisateurId)]);
    },
  }),
  route("DELETE", "/api/compte/cles/:cleId", {
    acces: TOUS_COMPLETS, confirmation: true,
    async agir({ db, session, param, journal }) {
      const { meta } = await db.prepare(
        `DELETE FROM cles_acces WHERE substr(id, 1, 64) = ?1 AND utilisateur_id = ?2
           AND ((SELECT COUNT(*) FROM cles_acces WHERE utilisateur_id = ?2) > 1 OR EXISTS (SELECT 1 FROM utilisateurs WHERE id = ?2 AND verif IS NOT NULL))`,
      ).bind(param("cleId"), session.utilisateurId).run();
      if (meta.changes !== 1) throw new Refus(409, "dernier_acces", "Choisissez un mot de passe ou enregistrez une autre clé avant de retirer celle-ci.");
      // Une clé retirée est souvent celle d'un appareil perdu : ses sessions ne doivent pas lui survivre.
      await db.batch([
        db.prepare("DELETE FROM sessions WHERE utilisateur_id = ?1 AND empreinte <> ?2").bind(session.utilisateurId, session.empreinte),
        await journal("cle_retiree"),
      ]);
    },
  }),
  route("POST", "/api/compte/codes", {
    acces: TOUS_COMPLETS, confirmation: true,
    async agir({ env, db, session, journal }) {
      const codes = nouveauxCodes();
      await db.batch([...(await enregistrerCodes(env, session.utilisateurId, codes)), await journal("codes_renouveles")]);
      return { codes };
    },
  }),
  route("DELETE", "/api/compte/sessions/:sessionId", {
    acces: TOUS_COMPLETS,
    async agir({ db, session, param }) {
      await db.prepare("DELETE FROM sessions WHERE id = ?1 AND utilisateur_id = ?2").bind(param("sessionId"), session.utilisateurId).run();
    },
  }),
];
