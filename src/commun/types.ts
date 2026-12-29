// Formes échangées entre le serveur et l'interface.

import type { Frequence } from "./calendrier.ts";
import type { GenreMission, GenreTrophee, StatutMission } from "./jeu.ts";
import type { MoteurId, ReglageMoteur } from "./moteurs.ts";
import type { Motif, Ton } from "./sentiment.ts";

export type Role = "admin" | "membre" | "client";
export const PERIODES = ["dernier", "30", "90", "365"] as const;
export type PeriodeToute = (typeof PERIODES)[number];
/** Du premier au dernier relevé choisi, par leurs identifiants. Deux fois le même : ce relevé seul. */
export type Plage = `${string}~${string}`;
export type Periode = PeriodeToute | Plage;
/** "tous", ou un ou deux moteurs séparés par une virgule, dans l'ordre de MOTEURS. */
export type FiltreMoteur = string;
/**
 * Filtres communs à tous les onglets. `theme` : la catégorie, nulle pour toutes, vide pour les questions pas encore
 * classées. `comparer` : les relevés mis en face, ou nul pour ceux qui précèdent.
 */
export type Filtres = { periode: Periode; moteur: FiltreMoteur; theme: string | null; comparer: Plage | null };
export const lirePlage = (valeur: string): [string, string] | null => {
  const lue = /^([A-Za-z0-9_-]{1,64})~([A-Za-z0-9_-]{1,64})$/.exec(valeur);
  return lue ? [lue[1]!, lue[2]!] : null;
};

export type Moi = {
  nom: string; email: string | null; role: Role; clientId: string | null; restreinte: boolean;
  /** Moyens dont ce compte dispose pour confirmer son identité. */
  motDePasse: boolean; cles: number;
};

/** Un projet réunit un ou plusieurs sites, chacun avec ses questions et ses concurrents. */
export type Projet = { id: string; nom: string };

/** Nombre de réponses, combien nomment le client, combien citent son site. */
export type Compte = { n: number; nomme: number; cite: number };
/** `citables` : réponses données avec la recherche web, les seules qui peuvent citer une source. */
export type Mesure = Compte & { citables: number };

/** `premier` : réponses qui nomment le client avant toutes les marques suivies. `voix` : ses mentions, et celles de toutes les marques suivies. */
export type Bilan = Mesure & { rang: number | null; premier: number; voix: [number, number] };

export type StatutReleve = "encours" | "termine" | "interrompu";
export type Releve = {
  id: string; cree: number; termine: number | null; statut: StatutReleve; motif: string | null;
  origine: "planifie" | "manuel"; prevues: number; recues: number;
};

export type LigneClient = {
  id: string; nom: string; projet: Projet;
  /** Premier domaine de la marque du client : c'est lui qui distingue deux sites d'un même projet. */
  domaine: string | null;
  /** Catégories des questions, pour le filtre commun aux onglets. */
  themes: string[];
  statut: "actif" | "pause"; prochain: number | null; questions: number;
  dernier: Releve | null; enCours: boolean; moteurs: Partial<Record<MoteurId, Compte>>;
  /** Motif du dernier relevé quand il a été coupé ou n'est pas parti. Réservé à l'agence. */
  alerte: string | null;
  /** Où en est le terrain. Nul avant la première manche, et pour un compte client quand l'agence ne le lui montre pas. */
  jeu: ResumeJeu | null;
  /** Vrai quand ce site est relié à Search Console ou à Analytics : un compte client voit alors l'onglet Performance. */
  google: boolean;
};

/** De 1 à 5 : la teinte d'un concurrent suivi dans les graphiques. Nulle pour le client et à partir du sixième concurrent. */
export type Couleur = number | null;

export type MarqueSuivie = { id: string; nom: string; estClient: boolean; casse: boolean; variantes: string[]; domaines: string[]; couleur: Couleur };
export type QuestionSuivie = { id: string; texte: string; theme: string | null; active: boolean };

export type FicheClient = {
  id: string; nom: string; projet: Projet; statut: "actif" | "pause"; pays: string; ville: string | null; region: string | null; fuseau: string;
  moteurs: MoteurId[]; frequence: Frequence; jour: number; heure: number; repetitions: number;
  plafond: number | null; prochain: number | null;
  marques: MarqueSuivie[]; questions: QuestionSuivie[];
  relecture: boolean;
  /** Vrai quand les comptes clients voient le terrain et les trophées. */
  jeuClient: boolean;
  /** Absent pour un compte client. En dollars. */
  couts?: { parReponse: Record<MoteurId, number>; ceMois: number };
};

/**
 * Une case du tableau : une question chez un moteur. `traits` code les réponses dans l'ordre,
 * un chiffre chacune : 0 rien, 1 nommé, 2 site cité, 3 nommé et cité.
 */
export type Case = Mesure & { rang: number | null; traits: string };

export type Mouvement = { questionId: string; moteur: MoteurId; avant: Compte; apres: Compte };

/** Deux taux mesurés sur les mêmes questions chez les mêmes moteurs. Chaque paire : favorables, total. */
export type Ecart = { avant: [number, number]; apres: [number, number] };
/** `partielle` : des questions ou un moteur manquent d'un côté, et sont donc laissés hors de la comparaison. */
export type Comparaison = { nomme: Ecart; cite: Ecart | null; partielle: boolean };

export type MarqueGeo = {
  id: string; nom: string; estClient: boolean; suivie: boolean; couleur: Couleur; n: number; rang: number | null;
  /** Réponses qui la nomment avant toutes les autres, et répartition par moteur. */
  premier: number; moteurs: Record<MoteurId, number>;
  /** Marque suivie dont ce nom est peut-être une autre écriture : "Tessandrel Rénovation" pour "Menuiserie Tessandrel". */
  proche: { id: string; nom: string } | null;
};
/** Les marques que les moteurs nomment d'eux-mêmes, déclarées ou non dans la fiche. Réservé à l'agence. */
export type VueGeo = {
  /** Réponses classées. Sur une longue période, les plus récentes seulement. */
  n: number;
  marques: MarqueGeo[];
  /** Relevé par relevé, nombre de réponses qui nomment chacune des marques non suivies les plus présentes. */
  parReleve: Record<string, Record<string, number>>;
  /** Noms relevés qui ne comptent pas : réseaux sociaux, labels, mots courants, ou écartés à la main. */
  ecartes: Array<{ id: string; nom: string; n: number }>;
  /** Vrai tant que des réponses attendent d'être relues, ou leurs noms d'être triés. */
  enCours: boolean;
};

/** Une marque de la fiche. `themes` : réponses qui la nomment, catégorie par catégorie (clé vide : questions pas encore classées). */
export type MarqueMesuree = {
  id: string; nom: string; estClient: boolean; couleur: Couleur; n: number; rang: number | null;
  premier: number; moteurs: Record<MoteurId, number>; themes: Record<string, number>;
};

/** Par catégorie : réponses reçues, celles qui nomment le client, celles qui nomment au moins un concurrent suivi.
 *  `sansSource` : celles qui ne citent aucun site, parmi les `citables`, seules à avoir pu en citer un. */
export type LigneCategorie = { theme: string; n: number; client: number; concurrents: number; citables: number; sansSource: number };

/** Un relevé dans la liste des dates à choisir. */
export type DateReleve = Pick<Releve, "id" | "cree" | "prevues" | "recues">;

/** Les questions dont le client est absent, et où au moins un concurrent suivi est nommé. */
export type VueEcart = {
  client: { id: string; nom: string };
  depuis: number | null;
  /** Questions qui ont reçu au moins une réponse. */
  mesurees: number;
  moteurs: MoteurId[];
  concurrents: Array<{ id: string; nom: string }>;
  /** `n` : réponses par moteur. `nommes` : par concurrent, réponses de chaque moteur qui le nomment. */
  lignes: Array<{ id: string; texte: string; theme: string | null; n: Partial<Record<MoteurId, number>>; nommes: Record<string, Partial<Record<MoteurId, number>>> }>;
};

export type Pointage = {
  client: { id: string; nom: string };
  /** Quand la période compte trop de réponses pour être lue en entier : date du plus ancien relevé compté. */
  depuis: number | null;
  /** Relevé affiché quand la période est "dernier". */
  releve: Releve | null;
  releves: Releve[];
  total: Bilan;
  comparaison: Comparaison | null;
  /** Les relevés choisis pour la comparaison : date du premier et du dernier, réponses reçues, et réponses qui nomment chaque marque suivie. Nul sans choix. */
  enFace: { du: number; au: number; n: number; marques: Record<string, number> } | null;
  categories: LigneCategorie[];
  parMoteur: Partial<Record<MoteurId, Bilan>>;
  questions: Array<{ id: string; texte: string; theme: string | null; active: boolean; cases: Partial<Record<MoteurId, Case>> }>;
  mouvements: Mouvement[];
  marques: MarqueMesuree[];
  evolution: Array<{ releveId: string; date: number; n: number; marques: Record<string, number> }>;
  sources: Array<{ domaine: string; citee: number; marqueId: string | null }>;
  /** Absent pour un compte client et dans un rapport partagé. */
  geo: VueGeo | null;
  application: Array<{ moteur: MoteurId; api: Compte; application: Compte }>;
};

/** Un site ou une page. `citee` et `consultee` comptent des réponses, `citations` les renvois vers lui. */
type Comptage = { citee: number; consultee: number; citations: number; questions: number; moteurs: Record<MoteurId, number> };
export type LigneSource = Comptage & {
  domaine: string;
  /** Réponses qui le citaient sur la période d'avant. Nul sans période d'avant, ou quand la liste d'avant ne va pas jusqu'à lui. */
  avant: number | null;
  /** Réponses qui le citent et nomment le client. */
  nomme: number;
  /** La catégorie où il est le plus souvent cité : `n` réponses sur les `sur` qu'elle a reçues avec une recherche web. Nom vide : pas encore classée. Nulle quand il n'est jamais cité. */
  theme: { nom: string; n: number; sur: number } | null;
  marque: { id: string; nom: string; estClient: boolean } | null;
};
export type LignePage = Comptage & { url: string; titre: string; domaine: string; marque: LigneSource["marque"] };
export type VueSources = {
  client: { id: string; nom: string };
  depuis: number | null;
  n: number;
  /** Réponses données avec une recherche web, dont les sources sont encore en base. */
  citables: number;
  /** Les mêmes, dont les sources ont été effacées à la fin de leur durée de conservation. */
  effacees: number;
  /** Réponses données avec une recherche web sur la période d'avant. */
  citablesAvant: number;
  /** Renvois vers une source, tous sites confondus. */
  citations: number;
  /** Moteurs qui ont répondu avec la recherche web sur la période. */
  moteurs: MoteurId[];
  sources: LigneSource[];
  pages: LignePage[];
  /** Cités sur la période d'avant, plus du tout sur celle-ci. */
  perdus: Array<{ domaine: string; avant: number }>;
};
/** `n` : réponses qui citent la page. `lues` : réponses qui l'ont lue sans la citer. */
export type PageSource = { url: string; titre: string; n: number; lues: number };

/** Les recherches lancées par les moteurs avant de répondre, question par question. */
export type VueRecherches = {
  client: { id: string; nom: string };
  depuis: number | null;
  marques: MarqueSuivie[];
  n: number;
  moteurs: MoteurId[];
  questions: Array<{
    id: string; texte: string; theme: string | null; active: boolean; cases: Partial<Record<MoteurId, Case>>;
    /** Recherches différentes, recherches en tout, et réponses qui en ont lancé. */
    distinctes: number; lancees: number; reponses: number;
  }>;
  /** Une ligne par recherche, question et moteur. `n` : réponses qui l'ont lancée, dont `nomme` et `cite`. */
  lignes: Array<{ texte: string; question: string; moteur: MoteurId; n: number; nomme: number; cite: number }>;
  /** Vrai quand la liste s'arrête aux recherches les plus fréquentes. */
  coupee: boolean;
};

export type VueVerbatims = {
  client: { id: string; nom: string };
  depuis: number | null;
  marques: MarqueSuivie[];
  /** Réponses qui nomment le client. La liste peut s'arrêter aux plus récentes. */
  n: number;
  phrases: Array<{ id: string; question: string; texte: string; moteur: MoteurId; extrait: string; rang: number | null; cite: boolean; cree: number; releve: string | null }>;
};

/** Le ton des réponses qui nomment le client. */
export type ComptesTon = Record<Ton, number>;
export type VueSentiment = {
  client: { id: string; nom: string };
  depuis: number | null;
  /** Réponses qui nomment le client, dont celles qui restent à lire, et celles de Gemini appuyées sur Google, jamais lues. */
  n: number; attente: number; exclues: number;
  moteurs: Partial<Record<MoteurId, ComptesTon>>;
  avant: ComptesTon;
/** Thèmes des éloges, puis des critiques et réserves. `mots` : tirés des réponses, jamais écrits par le modèle. */
  eloges: Array<{ motif: Motif; n: number; mots: string[] }>;
  reproches: Array<{ motif: Motif; n: number; mots: string[] }>;
  /** Les critiques, puis les réserves, les plus récentes d'abord. */
  phrases: Array<{ id: string; question: string; texte: string; moteur: MoteurId; ton: "negatif" | "reserve"; motif: Motif; phrase: string; cree: number; releve: string | null }>;
  /** Pourquoi la lecture n'avance pas. */
  arret: "coupee" | "sans_cle" | "plafond" | null;
};

/** Ce que les réponses affirment et que le site du client contredit, sur 90 jours. */
export type VueAffirmations = {
  client: { id: string; nom: string };
  /** Réponses lues, phrases comparées au site, phrases qui attendent. */
  n: number; verifiees: number; attente: number;
  site: { domaine: string; lu: number; pages: string[]; passages: number } | null;
  /** `phrase` : la plus récente. `preuve` : le passage du site, à l'adresse `url`. `autres` : formulations différentes de la même erreur. */
  lignes: Array<{
    id: string; phrase: string; preuve: string; url: string; ecartee: boolean; vu: number; question: { id: string; texte: string }; releve: string | null;
    k: number; moteurs: MoteurId[]; autres: number;
  }>;
};

export const AXES = ["acces", "contenu", "presence", "reputation"] as const;
export type Axe = (typeof AXES)[number];
export type Impact = "fort" | "moyen" | "faible";
export const STATUTS_ACTION = ["a_faire", "en_cours", "faite", "ecartee"] as const;
export type StatutAction = (typeof STATUTS_ACTION)[number];
/** Une recommandation, tirée des dernières mesures par une règle fixe. Les phrases s'écrivent dans l'interface. */
export type Recommandation = {
  /** "règle:sujet". Le sujet est un moteur, une catégorie, un genre de site ou un motif. */
  cle: string; axe: Axe; sujet: string; impact: Impact;
  /** Réponses, questions ou pages en cause, sur combien. */
  k: number; n: number;
  /** Ce qu'il faut nommer : robots, sites, recherches ou phrase. */
  noms: string[];
  /** Date de la mesure la plus récente qui la justifie. */
  vu: number;
  /** Pistes de l'onglet Missions qui y répondent. */
  genre: GenreMission | null; cibles: string[];
};
/** Ce que l'agence a noté sur une action. `etapes` : rangs des étapes cochées. */
export type SuiviAction = { statut: StatutAction; responsable: { id: string; nom: string } | null; echeance: number | null; etapes: number[]; note: string | null; par: string | null; le: number };
export type LignePlan = Omit<Recommandation, "cibles"> & { pistes: number; missions: number; suivi: SuiviAction | null };
export type VuePlan = {
  client: { id: string; nom: string; domaine: string | null };
  /** Date du dernier relevé pris en compte. */
  releve: number | null;
  prochain: number | null;
  equipe: Array<{ id: string; nom: string }>;
  lignes: LignePlan[];
  /** Actions faites que plus aucune mesure ne justifie. */
  reglees: Array<{ cle: string; par: string | null; le: number }>;
};
/** Une action terminée, à poser sur la courbe. `cle` pour une action du plan, `titre` pour une mission. */
export type RepereAction = { le: number; cle: string | null; titre: string | null };

/** Ce que le site laisse lire aux robots des trois moteurs. */
export type ControleAcces = {
  domaine: string; date: number;
  /** "lu", "absent" (404 : tout est permis), "ailleurs" (renvoi vers un domaine hors de la fiche), "illisible" (erreur du serveur ou délai dépassé). */
  robots: "lu" | "absent" | "ailleurs" | "illisible";
  statut: number | null;
  /** Domaine vers lequel le site renvoie, quand il n'est pas celui de la fiche. */
  vers: string | null;
  /** `permis` : ce robot peut lire les pages du site. `accueil` : il peut lire la page d'accueil. */
  regles: Array<{ robot: string; permis: boolean; accueil: boolean; nomme: boolean; interdits: number }>;
  plans: string[];
  llms: boolean;
};
export type VueAcces = { client: { id: string; nom: string }; domaines: string[]; controle: ControleAcces | null };

export type SourceReponse = { n: number; u: string; d: string; t: string; c: boolean; m: string | null };
export type Reponse = {
  id: string; moteur: MoteurId; origine: "api" | "application"; modele: string | null; texte: string | null; extrait: string | null;
  sources: SourceReponse[]; requetes: string[]; nomme: boolean; cite: boolean; rang: number | null; tronquee: boolean; cree: number;
  /** Faux quand la recherche web était coupée : les adresses du texte viennent alors de la mémoire du modèle. */
  recherche: boolean;
};
export type DetailQuestion = {
  client: { id: string; nom: string };
  question: QuestionSuivie;
  marques: MarqueSuivie[];
  /** Concurrents GEO nommés dans ces réponses. Vide pour un compte client. */
  geo: Array<{ id: string; nom: string }>;
  historique: Array<{ releveId: string; date: number; cases: Partial<Record<MoteurId, Case>> }>;
  releveId: string | null;
  reponses: Reponse[];
  observations: Reponse[];
};

export type Avancement = {
  releve: Releve | null;
  faites: number; attente: number; echecs: number;
  /** Réponses déjà reçues, un trait chacune, et nombre attendu, moteur par moteur. */
  moteurs: Array<{ moteur: MoteurId; traits: string; prevues: number }>;
  erreurs: Array<{ moteur: MoteurId; code: string; detail: string; n: number }>;
};

export type LigneExport = {
  date: number; question: string; theme: string | null; moteur: MoteurId; modele: string | null; origine: string;
  nomme: boolean; cite: boolean | null; rang: number | null; extrait: string | null; sources: string[];
  /** Marques suivies nommées dans la réponse, dans l'ordre du texte. */
  marques: string[];
  /** Concurrents GEO nommés dans la réponse. Absent pour un compte client. */
  geo: string[] | null;
};

export type Partage = { id: string; cree: number; expire: number; par: string; vue: number | null };

export type VueReglages = {
  agence: string; plafond: number; retention: number; sentiment: boolean;
  moteurs: Record<MoteurId, ReglageMoteur>;
  cles: Record<MoteurId, boolean>;
  base: { octets: number; maximum: number; reponses: number };
};

export type VueDepenses = {
  mois: string; total: number; plafond: number; prevu: number;
  lignes: Array<{ clientId: string; client: string | null; moteur: MoteurId; appels: number; recherches: number; cout: number }>;
  historique: Array<{ mois: string; cout: number }>;
};

export type VueEquipe = {
  comptes: Array<{ id: string; nom: string; email: string | null; role: Role; client: string | null; actif: boolean; motDePasse: boolean; cles: number; vu: number | null; moi: boolean }>;
  /** `motDePasse` : le lien donne un nouveau mot de passe à un compte existant. */
  invitations: Array<{ id: string; nom: string; role: Role; client: string | null; motDePasse: boolean; expire: number; par: string }>;
};

export type VueCompte = {
  nom: string; email: string | null; role: Role; motDePasse: boolean;
  cles: Array<{ id: string; nom: string; cree: number; utilisee: number | null; synchronisee: boolean }>;
  sessions: Array<{ id: string; appareil: string; vue: number; actuelle: boolean }>;
  codes: number;
};

export type LigneJournal = { id: number; date: number; auteur: string; action: string; cible: string | null; origine: string | null };

export type Rapport = { agence: string; expire: number; pointage: Pointage };

// Le jeu : une case est une question chez un moteur. La règle est dans jeu.ts.

/** Une manche : un relevé fini, arbitré. Les nombres comptent des cases. */
export type Manche = {
  releve: string; date: number; cases: number;
  /** Cases acquises après cette manche, dont celles que la manche a démenties. */
  tenues: number; aDefendre: number;
  aConfirmer: number; disputees: number; adverses: number; libres: number;
  /** Cases qui ont changé de main à cette manche. */
  prises: number; perdues: number;
};

export type CaseTerrain = {
  question: string; moteur: MoteurId;
  /** Une lettre par manche, de la plus ancienne à la plus récente (voir `Lettre`). */
  passe: string;
  /** Dernière manche : réponses reçues, celles qui nomment le client, et le détail trait par trait. */
  n: number; nomme: number; traits: string;
  /** Concurrent suivi le plus présent dans la case, et nombre de réponses qui le nomment. */
  rival: { id: string; n: number } | null;
  /** Tous les concurrents suivis nommés dans plus de la moitié des réponses, dans l'ordre de la fiche. */
  rivaux: string[];
};

export type Objectif = { cible: number; echeance: number; depart: number; cree: number; atteint: number | null };

export type VueTerrain = {
  client: { id: string; nom: string };
  /** Vrai quand un relevé fini attend encore d'être arbitré. */
  enAttente: boolean;
  marques: Array<{ id: string; nom: string; estClient: boolean; couleur: Couleur }>;
  questions: Array<{ id: string; texte: string; theme: string | null }>;
  cases: CaseTerrain[];
  /** De la plus ancienne à la plus récente, douze au plus. */
  manches: Manche[];
  objectif: Objectif | null;
  prochain: number | null;
  /** Trophées gagnés à la dernière manche. */
  trophees: Trophee[];
  /** Questions visées par une mission ouverte. Vide pour un compte client. */
  missions: Array<{ id: string; question: string; statut: StatutMission }>;
};

export type Trophee = {
  id: string; genre: GenreTrophee;
  /** Le concurrent dépassé, le thème, la mission. Nul quand le genre suffit. */
  sujet: string | null;
  gagne: number; releve: string | null;
  /** La réponse qui l'a déclenché. Nulle quand la preuve n'est pas une phrase. */
  preuve: { questionId: string; question: string; moteur: MoteurId; extrait: string; cree: number } | null;
};
export type VueTrophees = {
  client: { id: string; nom: string };
  /** La marque du client, pour surligner son nom dans les phrases. */
  marques: MarqueSuivie[];
  gagnes: Trophee[];
  /** Où en sont les autres : fait, à faire. Absent quand rien ne se compte. */
  progres: Partial<Record<GenreTrophee, [number, number]>>;
};

/**
 * Une mesure de mission à une manche. `k` sur `n` : pour une question, les réponses qui nomment le client ; pour un site, celles
 * qui le citent et nomment le client ; pour une page, celles qui la citent parmi celles qui l'ouvrent ; pour un accès, les robots admis.
 * `moteurs` : le même compte, moteur par moteur. `cases` : cases menées, sur les cases de la question. `temoin` : présence du
 * client sur toutes les autres questions. La comparaison au départ est dans mesure.ts.
 */
export type MesureMission = {
  date: number; releve: string | null; k: number; n: number; traits: string;
  moteurs: Partial<Record<MoteurId, [number, number]>>; cases: [number, number] | null; temoin: [number, number] | null;
};

export type Mission = {
  id: string; genre: GenreMission; titre: string; note: string | null; statut: StatutMission;
  question: { id: string; texte: string } | null; domaine: string | null; url: string | null;
  /** Celui dont le robot est bloqué, pour une mission d'accès. */
  moteur: MoteurId | null;
  /** Prénom de la personne qui l'a prise, pour savoir à qui parler. Rien n'est compté par personne. */
  par: string | null;
  cree: number; fait: number | null; clos: number | null;
  depart: MesureMission;
  /** Une par manche depuis que le travail est fait. */
  mesures: MesureMission[];
};

/** Une mission proposée. `enjeu` : cases que le client ne tient pas et que cette piste concerne. */
export type Piste = {
  cle: string; genre: GenreMission; enjeu: number; moteurs: MoteurId[];
  question: { id: string; texte: string } | null; domaine: string | null; url: string | null; titrePage: string | null;
  /** Ce qui la justifie : k réponses sur n, marques nommées à la place du client, sites cités dans ces réponses. */
  k: number; n: number;
  marques: Array<{ id: string; nom: string; n: number }>;
  sites: Array<{ domaine: string; n: number }>;
  /** Robots bloqués, pour une piste d'accès. */
  robots: string[];
};
export type VueMissions = { client: { id: string; nom: string }; prochain: number | null; concurrents: number; missions: Mission[]; pistes: Piste[] };

export type ResumeJeu = {
  manche: Manche;
  parMoteur: Partial<Record<MoteurId, { tenues: number; aConfirmer: number; cases: number }>>;
  objectif: Objectif | null;
  /** Nul pour un compte client. */
  missions: { enCours: number; aVerifier: number } | null;
};

/** Les premiers pas d'une installation neuve. `fait` : nul quand ce compte ne peut pas le savoir ou le faire. */
export type PriseEnMain = {
  etapes: Array<{ cle: "cles" | "projet" | "releve" | "acces" | "mission" | "equipe"; fait: boolean }>;
  /** Premier site, pour y mener. */
  site: string | null;
};

// Performance : ce que Google sait des visites venues des IA

export type AssistantId = "chatgpt" | "gemini" | "claude" | "perplexity" | "copilot" | "deepseek" | "grok" | "mistral" | "autres";

/** Search Console, réduite à ce que l'onglet montre. */
export type LectureGsc = {
  /** Affichages et clics dans les réponses d'IA de Google (AI Overviews et AI Mode réunis), jour par jour. */
  jours: Array<[jour: string, affichages: number, clics: number]>;
  /** Nul quand la période d'avant commence avant les premiers chiffres de Google. */
  avant: { affichages: number; clics: number } | null;
  /** Tous les clics venus de la recherche Google, IA comprise. */
  recherche: number;
  pages: Array<[url: string, affichages: number, clics: number]>;
};
export type Trafic = { visites: number; engagees: number; conversions: number; revenu: number };
export type LectureGa4 = {
  jours: Array<[jour: string, visites: number]>;
  assistants: Array<Trafic & { id: AssistantId; avant: number }>;
  avant: Trafic;
  /** Toutes les visites du site, IA comprise. */
  site: Trafic;
  pages: Array<[hote: string, chemin: string, visites: number, conversions: number]>;
  /** Ce que le site compte comme une conversion : ses événements clés, pour les visites venues des IA. */
  evenements: Array<[nom: string, n: number]>;
  devise: string;
};
export type PagePerformance = {
  cle: string; url: string;
  /** Réponses suivies qui la citent. */
  citations: number; moteurs: Record<MoteurId, number>;
  affichages: number; clics: number; visites: number; conversions: number;
};
/** Pourquoi une source ne se lit pas. */
export type SouciGoogle = "rompue" | "acces" | "api" | "debit" | "indisponible" | "portee" | "configuration";
export type LienGoogle = { gsc: string | null; ga4: { id: string; nom: string } | null };
export type VuePerformance = {
  /** Vrai quand un compte Google est relié à l'application. */
  reliee: boolean;
  lien: LienGoogle;
  jours: number; du: string; au: string; avantDu: string; avantAu: string;
  gsc: LectureGsc | null; ga4: LectureGa4 | null;
  /** Heure de la lecture la plus ancienne des deux. */
  lu: number | null;
  soucis: { gsc?: SouciGoogle; ga4?: SouciGoogle };
  pages: PagePerformance[];
};
export type VueGoogle = {
  /** Vrai quand les deux secrets de Google sont enregistrés chez Cloudflare. */
  configuree: boolean;
  /** À recopier chez Google, à la lettre près. */
  retour: string;
  connexion: { par: string; le: number; gsc: boolean; ga4: boolean; rompue: boolean } | null;
};
export type ProprietesGoogle = { gsc: string[]; ga4: Array<{ id: string; nom: string; compte: string }>; soucis: { gsc?: SouciGoogle; ga4?: SouciGoogle } };
