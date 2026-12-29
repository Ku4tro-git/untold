// Les phrases du plan d'actions. Le serveur donne une clé, "règle:sujet", et des nombres : le titre se tire de la clé seule,
// pour qu'une action réglée garde le sien quand plus aucune mesure ne la justifie.

import { FICHES, MOTEURS, type MoteurId } from "../commun/moteurs.ts";
import type { Motif } from "../commun/sentiment.ts";
import type { Genre } from "../commun/typologie.ts";
import type { Axe, Impact, LignePlan, StatutAction, VuePlan } from "../commun/types.ts";
import { clore, compter, dateCourte, enumerer, nombre, typo } from "./format.ts";

export const NOMS_MOTIFS: Record<Motif, string> = {
  prix: "Prix", delais: "Délais", qualite: "Qualité", service: "Service", confiance: "Confiance", offre: "Offre", autre: "Autres sujets",
};
export const NOMS_AXES: Record<Axe, string> = { acces: "Accès", contenu: "Contenu", presence: "Présence", reputation: "Réputation" };
/** Le métier qui s'en charge d'habitude. */
export const EQUIPES: Record<Axe, string> = { acces: "Technique", contenu: "Rédaction", presence: "Relations presse et partenaires", reputation: "Relation client" };
export const NOMS_IMPACTS: Record<Impact, string> = { fort: "Impact fort", moyen: "Impact moyen", faible: "Impact faible" };
export const NOMS_STATUTS: Record<StatutAction, string> = { a_faire: "À faire", en_cours: "En cours", faite: "Faite", ecartee: "Écartée" };

const REPROCHES: Record<Motif, string> = {
  prix: "les prix", delais: "les délais", qualite: "la qualité", service: "le service", confiance: "la confiance", offre: "l'offre", autre: "d'autres points",
};
const PRESENCES: Partial<Record<Genre, string>> = {
  avis: "Figurer dans les annuaires, avis et guides cités", social: "Prendre part aux réseaux et forums cités", presse: "Obtenir une mention dans la presse et les blogs cités",
  reference: "Figurer sur les sites publics et encyclopédies cités", commerce: "Être vendu dans les boutiques en ligne citées",
};
const estMoteur = (sujet: string): sujet is MoteurId => (MOTEURS as readonly string[]).includes(sujet);
const nommer = (sujet: string): string => (estMoteur(sujet) ? FICHES[sujet].nom : sujet);

const lire = (cle: string): { regle: string; sujet: string } => ({ regle: cle.slice(0, cle.indexOf(":")), sujet: cle.slice(cle.indexOf(":") + 1) });

export function intitulerAction(cle: string): string {
  const { regle, sujet } = lire(cle);
  switch (regle) {
    case "verifier": return "Vérifier que les robots peuvent lire le site";
    case "illisible": return "Rendre robots.txt lisible";
    case "robots": return `Ouvrir le site aux robots de ${nommer(sujet)}`;
    case "plan": return "Déclarer le plan du site dans robots.txt";
    case "reproche": return `Répondre aux critiques sur ${REPROCHES[sujet as Motif] ?? sujet}`;
    case "affirmations": return "Corriger les affirmations que le site contredit";
    case "categorie": return `Être nommé plus souvent dans "${sujet}"`;
    case "questions": return "Répondre aux questions où la marque n'apparaît jamais";
    case "moteur": return `Être nommé plus souvent par ${nommer(sujet)}`;
    case "pages": return "Faire citer les pages ouvertes et jamais citées";
    case "sites": return PRESENCES[sujet as Genre] ?? "Figurer sur les autres sites cités";
    case "recherches": return "Couvrir les recherches qui ne mènent jamais au site";
    default: return cle;
  }
}

const chemin = (url: string): string => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
const citer = (texte: string): string => `"${typo(texte)}"`;

/** Ce que l'on a mesuré, en une ou deux phrases. */
export function constater(l: LignePlan): string {
  const { regle, sujet } = lire(l.cle);
  const dont = (noms: string[]): string => (noms.length === 0 ? "" : l.k > noms.length ? `, dont ${enumerer(noms)}` : ` : ${enumerer(noms)}`);
  switch (regle) {
    case "verifier": return "robots.txt n'a pas encore été lu : rien ne dit si les moteurs ont le droit d'ouvrir les pages.";
    case "illisible": return `${l.noms[0]} n'a pas rendu son robots.txt à la vérification du ${clore(dateCourte(l.vu))} Un robot prudent peut alors renoncer à tout le site.`;
    case "robots": return `robots.txt ferme les pages à ${enumerer(l.noms)}. ${nommer(sujet)} ne peut pas s'appuyer dessus pour répondre.`;
    case "plan": return "robots.txt n'indique aucun plan du site. Les robots trouvent les pages par les liens, sans la liste complète.";
    case "reproche": return `${compter(l.k, "réponse")} sur ${nombre(l.n)} ${l.k < 2 ? "porte" : "portent"} une réserve ou une critique sur ce point en 90 jours${l.noms[0] ? `. Par exemple : ${citer(l.noms[0])}` : "."}`;
    case "affirmations": return `${compter(l.k, "passage")} du site ${l.k < 2 ? "dit" : "disent"} autre chose que les réponses. Par exemple, une IA écrit : ${citer(l.noms[0] ?? "")}`;
    case "categorie": return `Marque nommée dans ${compter(l.k, "réponse")} sur ${nombre(l.n)}, un écart avec les autres catégories trop grand pour tenir au hasard.`;
    case "questions": return `${compter(l.k, "question")} sur ${nombre(l.n)} n'${l.k < 2 ? "a" : "ont"} reçu aucune réponse qui nomme la marque au dernier relevé.`;
    case "moteur": return `Marque nommée dans ${compter(l.k, "réponse")} sur ${nombre(l.n)} de ${nommer(sujet)}, un écart avec les autres moteurs trop grand pour tenir au hasard.`;
    case "pages": return `${compter(l.k, "page")} du site ${l.k < 2 ? "a été ouverte" : "ont été ouvertes"} sans être ${l.k < 2 ? "citée" : "citées"}${dont(l.noms.map(chemin))}.`;
    case "sites": return `${compter(l.k, "site")} de ce genre ${l.k < 2 ? "est cité" : "sont cités"} dans des réponses où la marque manque${dont(l.noms)}.`;
    case "recherches": return `${compter(l.k, "recherche")} sur ${nombre(l.n)}, ${l.k < 2 ? "lancée" : "lancées"} plusieurs fois en 30 jours, n'${l.k < 2 ? "a" : "ont"} jamais fait citer le site${dont(l.noms.map(citer))}.`;
    default: return "";
  }
}

/** Les étapes d'une règle. L'agence les coche par leur rang : en ajouter une se fait à la fin. */
const ETAPES: Record<string, string[]> = {
  verifier: ["Ouvrir Accès des IA, dans l'onglet Sources", "Lancer la vérification, qui ne coûte rien"],
  illisible: ["Ouvrir l'adresse /robots.txt dans un navigateur", "Demander à l'hébergeur pourquoi elle échoue pour un robot : pare-feu, délai ou erreur du serveur", "Relancer la vérification dans Accès des IA"],
  robots: ["Retrouver la ligne Disallow qui vise ces robots dans robots.txt", "Vérifier avec le client que ce blocage n'est pas voulu", "Retirer la ligne et publier le fichier", "Vérifier que le pare-feu du site ne les refuse pas aussi", "Relancer la vérification dans Accès des IA"],
  plan: ["Trouver l'adresse du plan du site, souvent /sitemap.xml", "Vérifier qu'il liste les pages à jour", "Ajouter une ligne Sitemap avec cette adresse dans robots.txt"],
  reproche: ["Lire les phrases concernées dans Sentiment", "Ouvrir les sources citées par ces réponses pour retrouver l'origine du reproche", "Demander au client si le reproche est fondé, et ce qui a changé depuis", "Écrire la réponse sur la page du site qui traite du sujet, avec des faits et des dates", "Répondre aux avis en ligne qui portent sur ce point"],
  affirmations: ["Comparer chaque phrase au passage du site, dans Sentiment", "Écarter les rapprochements faux", "Vérifier que le site est à jour, et le corriger sinon", "Chercher les sites cités qui donnent l'ancienne information", "Leur demander la correction, avec l'adresse de la page exacte"],
  categorie: ["Lire les réponses de la catégorie qui nomment d'autres marques", "Lister ce qu'elles mentionnent et que le site ne dit pas", "Publier ou compléter une page qui répond à ces questions avec leurs mots", "Relier cette page depuis l'accueil et les pages voisines", "Prendre une mission sur les questions à reprendre"],
  questions: ["Choisir les questions qui correspondent à une offre réelle du client", "Vérifier pour chacune si une page du site y répond", "Écrire ou compléter ces pages, la réponse dans les premières lignes", "Prendre une mission par question reprise"],
  moteur: ["Comparer les sources de ce moteur à celles des deux autres", "Vérifier qu'il peut lire le site, dans Accès des IA", "Repérer les sites qu'il cite et où la marque manque", "Prendre une mission sur les questions qu'il laisse sans la marque"],
  pages: ["Relire chaque page avec les questions qui l'ont fait ouvrir", "Mettre la réponse dans le texte, avec prix, lieu et dates, et pas seulement en image", "Placer le nom de la marque près de cette réponse", "Dater la page"],
  sites: ["Ouvrir les pages que les moteurs citent", "Regarder qui y figure et comment on y entre", "Préparer une présentation avec le nom et l'adresse écrits comme sur le site", "Demander une fiche, un avis ou un article", "Prendre une mission par site contacté"],
  recherches: ["Lire les recherches concernées dans Query fan-outs", "Réunir celles qui demandent la même chose", "Associer chaque groupe à une page du site, ou noter qu'elle manque", "Reprendre leurs mots dans le titre et le début de la page"],
};
export const listerEtapes = (cle: string): string[] => ETAPES[lire(cle).regle] ?? [];

/** L'écran où se lit la mesure. */
export function trouverSource(cle: string): { page: string; nom: string } {
  const { regle } = lire(cle);
  if (["verifier", "illisible", "robots", "plan"].includes(regle)) return { page: "robots", nom: "Accès des IA" };
  if (regle === "reproche" || regle === "affirmations") return { page: "sentiment", nom: "Sentiment" };
  if (regle === "pages" || regle === "sites") return { page: "sources", nom: "Sources" };
  return { page: "questions", nom: "Query fan-outs" };
}

/** Encore observée après avoir été notée faite : elle redevient à faire. */
export const estRevenue = (l: LignePlan): boolean => l.suivi?.statut === "faite" && l.vu > l.suivi.le;
export const statuer = (l: LignePlan): StatutAction => (l.suivi && !estRevenue(l) ? l.suivi.statut : "a_faire");

/** L'action et son contexte, à coller dans l'assistant de son choix. */
export function rediger(v: VuePlan, l: LignePlan, note: string): string {
  const { client } = v;
  return [
    `Tu aides une agence à faire connaître ${client.nom}${client.domaine ? ` (${client.domaine})` : ""} dans les réponses de ChatGPT, Gemini et Claude.`,
    `Tâche : ${intitulerAction(l.cle)}.`,
    `Ce qui a été mesuré : ${constater(l)}`,
    ...(l.noms.length > 1 ? [`Éléments relevés :\n${l.noms.map((n) => `- ${n}`).join("\n")}`] : []),
    `Étapes prévues :\n${listerEtapes(l.cle).map((e, i) => `${i + 1}. ${e}`).join("\n")}`,
    ...(note ? [`Note de l'équipe : ${note}`] : []),
    "Commence par me demander ce qui te manque. N'invente aucun chiffre, avis ni référence : signale ce qui est à vérifier auprès du client. Propose ensuite des textes ou des réglages prêts à relire.",
  ].join("\n\n").replaceAll("\u00A0", " ");
}
