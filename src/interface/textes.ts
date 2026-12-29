import { FICHES, type MoteurId } from "../commun/moteurs.ts";
import { lirePlage, type LigneJournal, type Periode, type PeriodeToute, type Role } from "../commun/types.ts";
import { dateCourte } from "./format.ts";

export const PERIODES: ReadonlyArray<readonly [PeriodeToute, string]> = [
  ["dernier", "Dernier relevé"], ["30", "30 derniers jours"], ["90", "90 derniers jours"], ["365", "12 derniers mois"],
];
export type Reference = {
  /** "vs relevé précédent", après un écart. */
  vs: string;
  /** "Même part que le relevé précédent". */
  meme: string;
  /** "par rapport au relevé précédent", dans une phrase. */
  rapport: string;
};
const contre = (sigle: string, article: "le" | "les", nom: string): Reference => ({ vs: sigle, meme: `Même part que ${article} ${nom}`, rapport: `par rapport ${article === "le" ? "au" : "aux"} ${nom}` });

/** À quoi se comparent les chiffres affichés : la période d'avant, ou des relevés choisis dont on dit la date quand on la connaît. */
export function reference(periode: Periode, enFace?: { du: number; au: number } | null, choisie = false): Reference {
  if (enFace) {
    const seul = dateCourte(enFace.du) === dateCourte(enFace.au);
    const nom = seul ? `relevé du ${dateCourte(enFace.du)}` : `relevés du ${dateCourte(enFace.du)} au ${dateCourte(enFace.au)}`;
    return contre(`vs ${nom}`, seul ? "le" : "les", nom);
  }
  if (choisie) return contre("vs relevés choisis", "les", "relevés choisis");
  if (periode === "30" || periode === "90") return contre(`vs les ${periode} jours d'avant`, "les", `${periode} jours d'avant`);
  if (periode === "365") return contre("vs les 12 mois d'avant", "les", "12 mois d'avant");
  const plage = lirePlage(periode);
  if (plage && plage[0] !== plage[1]) return contre("vs les relevés d'avant", "les", "relevés d'avant");
  return contre("vs relevé précédent", "le", "relevé précédent");
}

export const ROLES: Record<Role, string> = { admin: "Administrateur", membre: "Membre de l'agence", client: "Client, lecture seule" };

export function erreurMoteur(moteur: MoteurId, code: string): string {
  const { nom, editeur } = FICHES[moteur];
  const textes: Record<string, string> = {
    cle_refusee: `${nom} : clé API absente ou refusée. Vérifiez le secret ${FICHES[moteur].secret}.`,
    credit_epuise: `${nom} : crédit épuisé chez ${editeur}. Rechargez le compte, puis relancez.`,
    debit: `${nom} : ${editeur} limite le débit. Nouvel essai automatique.`,
    indisponible: `${nom} : service indisponible. Nouvel essai automatique.`,
    delai: `${nom} : réponse trop longue à venir. Nouvel essai automatique.`,
    region: `${nom} : centre de données refusé par ${editeur}. Nouvel essai automatique depuis un autre.`,
    modele: `${nom} : modèle inconnu chez ${editeur}. Corrigez son nom dans Réglages.`,
    recherche_coupee: `${nom} : recherche web désactivée dans la console ${editeur}.`,
    refus: `${nom} : le moteur a refusé de répondre à une question.`,
    vide: `${nom} : réponse vide.`,
    perdue: `${nom} : réponse reçue mais non enregistrée. Elle compte dans la dépense.`,
  };
  return textes[code] ?? `${nom} : demande refusée par ${editeur}.`;
}

export const MOTIFS: Record<string, string> = {
  plafond: "le plafond de dépense était atteint", annule: "il a été arrêté à la main", expire: "il n'avançait plus depuis deux jours",
  sans_question: "aucune question n'est suivie", sans_cle: "aucune clé API n'est enregistrée",
  base_pleine: "la base de données est presque pleine",
};
/** La même chose en deux mots, pour la liste des clients. */
export const ALERTES: Record<string, string> = {
  plafond: "Plafond atteint", expire: "Relevé bloqué", sans_question: "Aucune question", sans_cle: "Clé API absente", base_pleine: "Base pleine", echecs: "Relevé incomplet",
};

const ACTIONS: Record<string, string> = {
  installation: "a créé un compte avec le code d'installation", connexion: "s'est connecté", connexion_secours: "a utilisé un code de secours",
  connexion_bloquee: "a essayé trop de mots de passe sur le compte de", mot_de_passe_change: "a changé de mot de passe", mot_de_passe_retire: "a retiré son mot de passe",
  lien_mot_de_passe: "a créé un lien de nouveau mot de passe pour", adresse_changee: "a changé d'adresse e-mail",
  compte_cree: "a créé son accès", compte_desactive: "a désactivé le compte", compte_reactive: "a réactivé le compte", compte_supprime: "a supprimé le compte",
  invitation_creee: "a invité", invitation_annulee: "a annulé l'invitation de", cle_ajoutee: "a ajouté une clé d'accès :", cle_retiree: "a retiré une clé d'accès",
  codes_renouveles: "a renouvelé ses codes de secours", client_cree: "a ajouté le site de", client_modifie: "a modifié la fiche de", client_supprime: "a supprimé le site de",
  concurrent_ajoute: "a ajouté le concurrent", concurrent_retire: "a retiré le concurrent", marque_modifiee: "a modifié la marque",
  concurrent_geo_ecarte: "a écarté des concurrents GEO", concurrent_geo_remis: "a remis parmi les concurrents GEO", question_supprimee: "a supprimé la question :",
  partage_cree: "a créé un lien de partage pour", partage_revoque: "a révoqué un lien de partage", releve_lance: "a lancé un relevé pour", releve_annule: "a arrêté un relevé", projet_renomme: "a renommé le projet", site_deplace: "a déplacé le site",
  observation_ajoutee: "a recopié une réponse à la question :", reglages_modifies: "a modifié les réglages :",
  textes_effaces: "a effacé des textes anciens, la base approchant de sa limite",
};

/** "Camille a lancé un relevé pour Menuiserie Tessandrel". La cible se tait quand elle répète l'auteur. */
export const raconter = ({ auteur, action, cible }: LigneJournal): string =>
  `${auteur} ${ACTIONS[action] ?? action} ${cible && cible !== auteur ? cible : ""}`.trim().replace(/ :$/, "");
