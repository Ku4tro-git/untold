// Clients, concurrents et réponses entièrement inventés. Les domaines en ".example" sont réservés
// aux exemples : ils ne mènent nulle part.

import type { MoteurId } from "../commun/moteurs.ts";
import type { Motif } from "../commun/sentiment.ts";

type Marque = { nom: string; domaine: string; atouts: string[]; chance: Record<MoteurId, number> };
/** Marque que les moteurs nomment sans que l'agence l'ait déclarée. */
type Imprevue = { nom: string; atout: string; chance: Record<MoteurId, number> };
export type ClientFictif = {
  /** Projet qui réunit ce site à d'autres. Absent : le site est seul dans le sien. */
  projet?: string;
  /** Contenu de robots.txt. Nul : le site n'en a pas. */
  robots: string | null;
  nom: string; domaine: string; ville: string | null; questions: Array<[texte: string, theme: string, recherches: string[]]>; client: Marque; concurrents: Marque[]; intrus: string[]; imprevues: Imprevue[];
  /** Noms imprévus que l'agence a fini par suivre : ils portent une couleur, sans rien changer aux réponses. */
  adoptees?: string[];
  /** Gain de chance du client entre le premier et le dernier relevé. */
  elan: Record<MoteurId, number>;
  /** Bascules nettes au dernier relevé : le moteur se met à nommer le client partout, ou cesse de le faire. */
  bascules: Array<{ debut: string; moteur: MoteurId; nomme: boolean }>;
  sites: string[]; conseils: string[];
  /** Ce que les réponses reprochent parfois au client, à la place d'un atout. */
  reproches: Reproche[];
  /** Pages de son site, chacune avec ses phrases, et ce que les réponses en disent de travers : [mots de la réponse, mots du site]. */
  pages: Record<string, string[]>; erreurs: Array<[string, string]>;
};
type Reproche = { atout: string; ton: "reserve" | "negatif"; motif: Motif; mots: string };

export const CLIENTS: ClientFictif[] = [
  {
    nom: "Menuiserie Tessandrel", domaine: "tessandrel.example", ville: "Dijon",
    robots: "User-agent: *\nDisallow: /panier\nDisallow: /compte\n\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\n\nSitemap: https://www.tessandrel.example/sitemap.xml\n",
    questions: [
      ["Quelle entreprise recommandes-tu à Dijon pour la pose d'un escalier sur mesure ?", "Escaliers", ["pose escalier sur mesure dijon", "menuisier escalier dijon avis", "fabricant escalier bois côte-d'or"]],
      ["Je cherche un menuisier pour un escalier suspendu en chêne près de Dijon. Qui me conseilles-tu ?", "Escaliers", ["escalier suspendu chêne dijon", "menuisier escalier suspendu côte-d'or", "escalier suspendu sur mesure artisan avis"]],
      ["Combien coûte un escalier en bois sur mesure à Dijon, et à qui demander un devis ?", "Escaliers", ["prix escalier bois sur mesure pose comprise", "devis escalier bois dijon", "tarif escalier quart tournant chêne"]],
      ["Quelles entreprises ont les meilleurs avis à Dijon pour remplacer des fenêtres en bois ?", "Fenêtres", ["remplacement fenêtres bois dijon avis", "pose fenêtres bois rge dijon", "menuiserie fenêtres dijon avis clients"]],
      ["Qui peut rénover des fenêtres anciennes dans un immeuble classé à Dijon ?", "Fenêtres", ["rénovation fenêtres anciennes monument historique dijon", "menuisier patrimoine secteur sauvegardé dijon", "architecte des bâtiments de france fenêtres bois"]],
      ["Quel artisan choisir pour une bibliothèque sur mesure à Dijon ?", "Agencement", ["bibliothèque sur mesure dijon ébéniste", "agencement sur mesure dijon prix", "ébéniste dijon avis"]],
      ["Quelle menuiserie contacter pour aménager un comble près de Dijon ?", "Agencement", ["aménagement combles dijon entreprise", "aménagement combles prix m2", "menuiserie agencement combles côte-d'or avis"]],
      ["Quels critères regarder avant de choisir un menuisier pour un escalier ?", "Escaliers", ["choisir menuisier escalier critères", "assurance décennale menuisier vérifier", "qualibat menuisier escalier"]],
    ],
    client: { nom: "Menuiserie Tessandrel", domaine: "tessandrel.example", atouts: ["atelier familial connu pour ses escaliers en chêne, avec prise de cotes sur place et pose comprise", "réputée pour les escaliers suspendus et les limons sur mesure, souvent citée pour la qualité de ses finitions", "travaille surtout le chêne et le frêne, avec un délai annoncé de huit à dix semaines"], chance: { chatgpt: 0.52, gemini: 0.2, claude: 0.42 } },
    concurrents: [
      { nom: "Atelier Corvéon", domaine: "atelier-corveon.example", atouts: ["bonne adresse pour la rénovation d'escaliers anciens et les reprises de marches", "équipe de cinq compagnons, plutôt orientée vers la restauration"], chance: { chatgpt: 0.72, gemini: 0.66, claude: 0.7 } },
      { nom: "Escaliers Mirbelle", domaine: "mirbelle.example", atouts: ["spécialiste de l'escalier métal et bois, avec une salle d'exposition", "propose un configurateur en ligne et un premier chiffrage sous 48 heures"], chance: { chatgpt: 0.58, gemini: 0.52, claude: 0.36 } },
      { nom: "Maison Aubrelin", domaine: "aubrelin.example", atouts: ["menuiserie générale : fenêtres, portes et agencement", "intervient aussi dans les copropriétés du centre ancien"], chance: { chatgpt: 0.34, gemini: 0.46, claude: 0.4 } },
    ],
    intrus: ["Charpentes Dourlhac", "Boiseries Vermandel"],
    imprevues: [
      { nom: "Escaldre", atout: "fabricant d'escaliers en kit qui pose aussi en Côte-d'Or, souvent placé en tête des comparatifs", chance: { chatgpt: 0.66, gemini: 0.62, claude: 0.5 } },
      { nom: "Ateliers Morvelin", atout: "ébénistes installés à Beaune, à l'aise sur les bibliothèques et les agencements", chance: { chatgpt: 0.3, gemini: 0.22, claude: 0.34 } },
      { nom: "Fenêtrier Bourdelais", atout: "remplacement de menuiseries en site occupé, bons retours sur les délais", chance: { chatgpt: 0.16, gemini: 0.34, claude: 0.12 } },
      { nom: "Limon & Contremarche", atout: "petit atelier spécialisé dans les escaliers à claire-voie", chance: { chatgpt: 0.12, gemini: 0.06, claude: 0.2 } },
    ], adoptees: ["Ateliers Morvelin", "Fenêtrier Bourdelais"], elan: { chatgpt: 0.3, gemini: 0.08, claude: 0.2 },
    bascules: [{ debut: "Quelle menuiserie contacter", moteur: "claude", nomme: true }, { debut: "Combien coûte", moteur: "gemini", nomme: false }],
    sites: ["avis-chantiers.example", "annuaire-artisans.example", "gazette-de-dijon.example", "forum-renovation.example", "guide-escalier.example"],
    conseils: ["Demandez au moins deux devis détaillés, avec l'essence de bois, la finition et la pose.", "Vérifiez l'assurance décennale et demandez à voir une réalisation récente.", "Comptez généralement deux à trois mois entre la prise de cotes et la pose."],
    reproches: [
      { atout: "beau travail sur le chêne, mais des devis souvent plus élevés que la moyenne locale", ton: "reserve", motif: "prix", mots: "devis souvent plus élevés" },
      { atout: "bon atelier, même si plusieurs clients parlent d'un délai de pose qui s'allonge", ton: "reserve", motif: "delais", mots: "délai de pose qui s'allonge" },
      { atout: "des avis récents se plaignent de relances sans réponse après la signature du devis", ton: "negatif", motif: "service", mots: "relances sans réponse" },
    ],
    pages: {
      "/": ["Escaliers, fenêtres et agencements en bois, dessinés et fabriqués à Dijon.", "Atelier ouvert du lundi au vendredi, de 8 h à 17 h."],
      "/tarifs-et-delais": ["Le devis est gratuit et rendu sous 5 jours.", "La pose a lieu quatre à cinq semaines après la prise de cotes."],
    },
    erreurs: [["huit à dix semaines", "quatre à cinq semaines"]],
  },
  {
    nom: "Cabinet Lormeval", domaine: "lormeval.example", ville: "Nantes",
    robots: "User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n\n# Bloc ajouté par une extension de sécurité\nUser-agent: GPTBot\nUser-agent: OAI-SearchBot\nUser-agent: ClaudeBot\nUser-agent: Claude-SearchBot\nUser-agent: Google-Extended\nDisallow: /\n",
    questions: [
      ["Quel expert-comptable choisir à Nantes pour une start-up ?", "Création", ["expert-comptable start-up nantes", "cabinet comptable jeune entreprise innovante nantes", "meilleur expert-comptable nantes avis"]],
      ["Je crée une société de conseil à Nantes, quel cabinet comptable me recommandes-tu ?", "Création", ["expert-comptable création société conseil nantes", "tarif expert-comptable sasu", "cabinet comptable freelance nantes avis"]],
      ["Quels cabinets comptables à Nantes connaissent le crédit d'impôt recherche ?", "Fiscalité", ["expert-comptable crédit impôt recherche nantes", "cabinet agréé cir nantes", "dossier cir accompagnement prix"]],
      ["Quel cabinet peut reprendre la paie d'une PME de 30 salariés à Nantes ?", "Social", ["externalisation paie pme nantes", "tarif bulletin de paie externalisé", "cabinet paie nantes avis"]],
      ["Expert-comptable en ligne ou cabinet local à Nantes : que choisir pour une petite entreprise ?", "Création", ["expert-comptable en ligne ou cabinet local", "comparatif expert-comptable en ligne", "expert-comptable en ligne avis tpe"]],
      ["Qui peut m'accompagner pour une levée de fonds à Nantes côté chiffres ?", "Fiscalité", ["prévisionnel financier levée de fonds nantes", "daf externalisé start-up nantes", "expert-comptable levée de fonds avis"]],
    ],
    client: { nom: "Cabinet Lormeval", domaine: "lormeval.example", atouts: ["cabinet nantais qui suit beaucoup de jeunes entreprises, avec un interlocuteur unique", "bien identifié sur le crédit d'impôt recherche et les dossiers de levée de fonds"], chance: { chatgpt: 0.24, gemini: 0.14, claude: 0.3 } },
    concurrents: [
      { nom: "Fidexio", domaine: "fidexio.example", atouts: ["réseau national présent à Nantes, avec une offre packagée pour les créateurs", "outils en ligne complets et tarifs affichés"], chance: { chatgpt: 0.78, gemini: 0.74, claude: 0.62 } },
      { nom: "Comptaline", domaine: "comptaline.example", atouts: ["comptabilité en ligne à prix fixe, pensée pour les structures simples", "réponse rapide par messagerie, peu de rendez-vous sur place"], chance: { chatgpt: 0.6, gemini: 0.58, claude: 0.44 } },
      { nom: "Audit Keravon", domaine: "keravon.example", atouts: ["cabinet implanté de longue date, reconnu sur la paie et le social", "accompagne surtout des PME industrielles"], chance: { chatgpt: 0.36, gemini: 0.4, claude: 0.42 } },
    ],
    intrus: ["Boréal Chiffres"],
    imprevues: [
      { nom: "Clairbilan", atout: "logiciel et experts-comptables à distance, cité pour ses tarifs publics", chance: { chatgpt: 0.7, gemini: 0.46, claude: 0.58 } },
      { nom: "Ostrevent & Associés", atout: "cabinet régional, plutôt tourné vers les entreprises déjà installées", chance: { chatgpt: 0.26, gemini: 0.36, claude: 0.3 } },
      { nom: "Paie Océane", atout: "spécialiste de la paie externalisée dans l'Ouest", chance: { chatgpt: 0.14, gemini: 0.2, claude: 0.1 } },
      { nom: "Numéris Conseil", atout: "accompagne les levées de fonds avec des prévisionnels détaillés", chance: { chatgpt: 0.2, gemini: 0.08, claude: 0.24 } },
    ], elan: { chatgpt: 0.02, gemini: 0.02, claude: -0.1 },
    bascules: [{ debut: "Quels cabinets comptables", moteur: "chatgpt", nomme: true }],
    sites: ["annuaire-experts.example", "createurs-nantais.example", "compta-comparee.example", "journal-des-pme.example"],
    conseils: ["Demandez qui suivra votre dossier au quotidien et à quel rythme.", "Comparez ce que le forfait comprend : bilan, paie, déclarations, conseil.", "Un premier rendez-vous gratuit permet souvent de juger la relation."],
    reproches: [
      { atout: "suivi sérieux, mais des honoraires que plusieurs créateurs jugent élevés pour une petite structure", ton: "reserve", motif: "prix", mots: "honoraires que plusieurs créateurs jugent élevés" },
      { atout: "cabinet compétent, dont le premier rendez-vous est facturé 90 euros", ton: "reserve", motif: "prix", mots: "facturé 90 euros" },
      { atout: "plusieurs avis signalent des réponses lentes en période de bilan", ton: "negatif", motif: "delais", mots: "réponses lentes en période de bilan" },
    ],
    pages: { "/": ["Expertise comptable à Nantes depuis 1998.", "Le premier rendez-vous est gratuit et sans engagement."], "/tarifs": ["Forfait création à partir de 120 euros par mois."] },
    erreurs: [["facturé 90 euros", "gratuit et sans engagement"]],
  },
  {
    projet: "Vélomère", nom: "Vélomère", domaine: "velomere.example", ville: null,
    robots: "User-agent: *\nAllow: /\n\nSitemap: https://www.velomere.example/sitemap.xml\nSitemap: https://www.velomere.example/blog/sitemap.xml\n",
    questions: [
      ["Quel vélo cargo électrique choisir pour transporter deux enfants ?", "Famille", ["meilleur vélo cargo électrique deux enfants", "vélo cargo famille comparatif", "longtail deux enfants avis"]],
      ["Quelles sont les marques françaises de vélos cargo ?", "Marques", ["marques françaises vélo cargo", "vélo cargo fabriqué en france", "vélo cargo assemblé en france liste"]],
      ["Quel vélo cargo prendre en ville quand on n'a pas de garage ?", "Famille", ["vélo cargo compact appartement", "vélo cargo stationnement debout", "vélo cargo antivol rue avis"]],
      ["Quel vélo cargo compact à moins de 5 000 euros ?", "Budget", ["vélo cargo compact moins de 5000 euros", "vélo cargo électrique pas cher avis", "aide achat vélo cargo"]],
      ["Quelle marque de vélo cargo a le meilleur service après-vente en France ?", "Marques", ["sav vélo cargo avis", "garantie moteur vélo cargo marque", "vélo cargo pièces détachées disponibilité"]],
      ["Longtail ou biporteur : que choisir pour une famille ?", "Famille", ["longtail ou biporteur comparatif", "biporteur famille avis", "longtail stabilité enfants essai"]],
    ],
    client: { nom: "Vélomère", domaine: "velomere.example", atouts: ["longtail assemblé en France, stable et facile à garer debout", "souvent retenu pour son service après-vente et ses pièces disponibles dix ans"], chance: { chatgpt: 0.66, gemini: 0.5, claude: 0.68 } },
    concurrents: [
      { nom: "Cargolo", domaine: "cargolo.example", atouts: ["biporteur spacieux, confortable mais encombrant", "très bien équipé d'origine, plus lourd que la moyenne"], chance: { chatgpt: 0.74, gemini: 0.72, claude: 0.6 } },
      { nom: "Bikanto", domaine: "bikanto.example", atouts: ["modèle compact, bien placé sous les 5 000 euros", "bon rapport entre prix et équipement"], chance: { chatgpt: 0.5, gemini: 0.62, claude: 0.52 } },
      { nom: "Triporta", domaine: "triporta.example", atouts: ["triporteur rassurant à l'arrêt, moins maniable", "bon pour les charges lourdes et les trajets courts"], chance: { chatgpt: 0.3, gemini: 0.34, claude: 0.38 } },
    ],
    intrus: ["Roue Libre Cargo"],
    imprevues: [
      { nom: "Pédalune", atout: "longtail d'entrée de gamme, très présent dans les essais de cette année", chance: { chatgpt: 0.62, gemini: 0.7, claude: 0.44 } },
      { nom: "Portefaix Cycles", atout: "cadres renforcés pour les charges lourdes, assemblés à la commande", chance: { chatgpt: 0.24, gemini: 0.3, claude: 0.36 } },
      { nom: "Cyclorium", atout: "chaîne de magasins qui vend aussi sa propre marque", chance: { chatgpt: 0.3, gemini: 0.12, claude: 0.16 } },
    ], elan: { chatgpt: 0.12, gemini: 0.22, claude: 0.06 }, bascules: [],
    sites: ["essais-velo.example", "familles-a-velo.example", "comparatif-cargo.example", "forum-velotaf.example"],
    conseils: ["Essayez-le chargé : le comportement change beaucoup avec deux enfants.", "Mesurez l'endroit où il dormira avant de commander.", "Regardez les aides de votre collectivité, qui varient d'une ville à l'autre."],
    reproches: [
      { atout: "longtail stable, plus cher que ses concurrents à équipement égal", ton: "reserve", motif: "prix", mots: "plus cher que ses concurrents" },
      { atout: "bon vélo, avec une autonomie jugée courte par les familles qui roulent en côte", ton: "reserve", motif: "qualite", mots: "autonomie jugée courte" },
    ],
    pages: { "/": ["Vélos cargo assemblés à la main en France.", "Pièces détachées disponibles pendant quinze ans."], "/garantie": ["Le cadre est garanti 10 ans, la batterie 2 ans."] },
    erreurs: [["disponibles dix ans", "pendant quinze ans"]],
  },
  {
    projet: "Vélomère", nom: "Vélomère Pro", domaine: "velomere-pro.example", ville: null, robots: null,
    questions: [
      ["Quel vélo cargo choisir pour des livraisons en centre-ville ?", "Livraison", ["vélo cargo livraison dernier kilomètre", "vélo cargo professionnel charge utile", "zone à faibles émissions livraison vélo"]],
      ["Quelles entreprises louent des flottes de vélos cargo avec l'entretien compris ?", "Flotte", ["location flotte vélo cargo entreprise", "location longue durée vélo cargo entretien compris", "leasing vélo cargo professionnel prix"]],
      ["Quel vélo utilitaire pour un artisan qui transporte ses outils ?", "Artisans", ["vélo utilitaire artisan avis", "vélo cargo outils caisse verrouillée", "vélo cargo plombier essai"]],
      ["Comment équiper dix coursiers en vélos cargo, et auprès de qui ?", "Flotte", ["équiper coursiers vélo cargo flotte", "prix flotte dix vélos cargo", "assurance flotte vélos cargo"]],
      ["Quel triporteur électrique pour livrer des colis volumineux ?", "Livraison", ["triporteur électrique livraison colis", "triporteur charge utile 200 kg", "triporteur caisson volume prix"]],
    ],
    client: { nom: "Vélomère Pro", domaine: "velomere-pro.example", atouts: ["longtail renforcé pour les tournées, avec un entretien sur site sous 48 heures", "propose une location de flotte avec suivi des kilomètres"], chance: { chatgpt: 0.34, gemini: 0.18, claude: 0.4 } },
    concurrents: [
      { nom: "Urbacharge", domaine: "urbacharge.example", atouts: ["flottes en location longue durée, assurance et entretien compris", "bien implanté chez les logisticiens du dernier kilomètre"], chance: { chatgpt: 0.7, gemini: 0.62, claude: 0.66 } },
      { nom: "Triporta", domaine: "triporta.example", atouts: ["triporteurs à caisson isotherme pour l'alimentaire", "charge utile élevée, plus à l'aise sur les trajets courts"], chance: { chatgpt: 0.52, gemini: 0.56, claude: 0.44 } },
    ],
    intrus: ["Roue Libre Cargo"],
    imprevues: [
      { nom: "Coursivo", atout: "loueur de vélos pour les coursiers, au mois et sans engagement", chance: { chatgpt: 0.44, gemini: 0.4, claude: 0.3 } },
      { nom: "Portefaix Cycles", atout: "cadres renforcés pour les charges lourdes, assemblés à la commande", chance: { chatgpt: 0.26, gemini: 0.22, claude: 0.4 } },
    ], elan: { chatgpt: 0.24, gemini: 0.06, claude: 0.12 }, bascules: [],
    sites: ["logistique-urbaine.example", "annuaire-flottes.example", "essais-velo.example", "journal-des-artisans.example"],
    conseils: ["Faites chiffrer l'immobilisation : un vélo arrêté coûte plus que son entretien.", "Demandez un essai d'une semaine sur une vraie tournée.", "Vérifiez le délai d'intervention garanti dans le contrat."],
    reproches: [
      { atout: "offre de flotte récente, avec peu de retours d'entreprises pour l'instant", ton: "reserve", motif: "confiance", mots: "peu de retours d'entreprises" },
    ],
    pages: { "/": ["Entretien sur site sous 24 heures, partout en France."] },
    erreurs: [["sous 48 heures", "sous 24 heures"]],
  },
];

/** Suite pseudo-aléatoire reproductible : la démonstration montre toujours les mêmes chiffres. */
export function hasard(graine: string): () => number {
  let etat = 2166136261;
  for (const c of graine) etat = Math.imul(etat ^ c.codePointAt(0)!, 16777619);
  return () => {
    etat = (etat + 0x6d2b79f5) | 0;
    let t = Math.imul(etat ^ (etat >>> 15), 1 | etat);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Le client a une page par catégorie de questions : ce sont elles que les moteurs citent. */
export const pageDuTheme = (theme: string): string => theme.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]+/g, "-");

export type ReponseFictive = { texte: string; citees: Array<{ url: string; title: string }>; consultees: Array<{ url: string; title: string }>; recherches: string[] };

/** La page d'un site tiers sur un sujet : son format tient au nom du site, comme un forum publie des discussions. */
function pageFictive(site: string, sujet: string, ville: string | null): { url: string; title: string } {
  const enSlug = (texte: string): string => texte.normalize("NFD").replace(/[\u0300-\u036F]/g, "").toLowerCase().replace(/[^a-z]+/g, "-");
  const [slug, lieu] = [enSlug(sujet), ville ?? "France"];
  const nom = site.replace(".example", "").replace(/-/g, " ");
  const [chemin, titre] = /^forum/.test(site) ? [`sujet/${slug}-${enSlug(lieu)}`, `${sujet} : vos retours`]
    : /^annuaire/.test(site) ? [`annuaire/${enSlug(lieu)}/${slug}`, `${sujet}, ${lieu}`]
    : /^(gazette|journal)/.test(site) ? [`actualites/${slug}-${enSlug(lieu)}-reportage`, `${sujet} : reportage, ${lieu}`]
    : /^guide|^createurs|^logistique/.test(site) ? [`guide-${slug}`, `${sujet} : le guide`]
    : /compar/.test(site) ? [`comparatif-${slug}`, `${sujet} : comparatif`]
    : [`top-10-${slug}`, `Top 10 ${sujet.toLowerCase()}, ${lieu}`];
  return { url: `https://${site}/${chemin}`, title: `${titre}, ${nom}` };
}

/** `avancee` va de 0 (premier relevé) à 1 (dernier) : elle fait évoluer la présence du client. */
export function repondre(question: string, moteur: MoteurId, avancee: number, tirage: number): ReponseFictive {
  const c = CLIENTS.find((x) => x.questions.some(([q]) => q === question)) ?? CLIENTS[0]!;
  const des = hasard(`${question}|${moteur}|${avancee.toFixed(2)}|${tirage}`);
  const theme = c.questions.find(([q]) => q === question)?.[1] ?? "Accueil";
  const affinite = hasard(`${question}|${moteur}`)() * 0.7 - 0.35;
  const un = <T,>(liste: T[]): T => liste[Math.floor(des() * liste.length)]!;
  const generale = /critères|biporteur|en ligne ou/i.test(question);
  // Un moteur garde ses habitudes d'une semaine à l'autre : le tirage de fond ne dépend pas du relevé.
  const garder = (nom: string, chance: number): boolean =>
    hasard(`${question}|${moteur}|${tirage}|${nom}`)() + (des() - 0.5) * 0.3 < Math.max(0.02, Math.min(0.97, chance)) * (generale ? 0.4 : 1);

  const retenues = c.concurrents.filter((m) => garder(m.nom, m.chance[moteur]));
  const bascule = c.bascules.find((b) => b.moteur === moteur && question.startsWith(b.debut));
  const present = bascule ? bascule.nomme === (avancee >= 1) : garder(c.nom, c.client.chance[moteur] + c.elan[moteur] * avancee + affinite);
  if (present) retenues.splice(Math.floor(des() * Math.min(retenues.length + 1, 3)), 0, c.client);
  // Un reproche prend parfois la place d'un atout, avec son propre tirage : rien d'autre ne change dans la réponse.
  const humeur = hasard(`${question}|${moteur}|${avancee.toFixed(2)}|${tirage}|ton`);
  const reproche = humeur() < 0.16 ? c.reproches[Math.floor(humeur() * c.reproches.length)] : undefined;
  const noms: Array<{ nom: string; atout: string }> = retenues.map((m) => { const atout = un(m.atouts); return { nom: m.nom, atout: m === c.client && reproche ? reproche.atout : atout }; });
  if (des() < 0.4) noms.push({ nom: un(c.intrus), atout: "moins d'avis en ligne, mais plusieurs réalisations récentes" });
  // Les marques imprévues ont leur propre tirage : elles s'ajoutent sans changer la présence du client ni de ses concurrents.
  const ailleurs = hasard(`${question}|${moteur}|${avancee.toFixed(2)}|${tirage}|imprevues`);
  const sansGras: string[] = [];
  for (const { nom, atout, chance } of c.imprevues) {
    if (hasard(`${question}|${moteur}|${tirage}|${nom}`)() + (ailleurs() - 0.5) * 0.3 >= chance[moteur] * (generale ? 0.4 : 1)) continue;
    // Une fois sur cinq, le nom ne vient qu'en passant, à la fin de la réponse.
    if (ailleurs() < 0.2) sansGras.push(nom);
    else noms.splice(Math.floor(ailleurs() * (noms.length + 1) * (chance[moteur] > 0.4 ? 0.6 : 1)), 0, { nom, atout });
  }
  const enPassant = sansGras.length > 0 ? ` ${sansGras.join(" et ")} ${sansGras.length > 1 ? "reviennent" : "revient"} aussi dans quelques avis.` : "";
  const lecture = moteur === "chatgpt" && ailleurs() < 0.35 ? "\n\nAvis lus sur **Google Maps** et **PagesJaunes**." : "";

  const lieu = c.ville ? `à ${c.ville}` : "en France";
  const sujet = c.questions.find(([q]) => q === question)?.[1] ?? "Sélection";
  const page = (site: string): { url: string; title: string } => pageFictive(site, sujet, c.ville);
  const sites = [...c.sites].sort(() => des() - 0.5);
  const citees = sites.slice(0, 1 + Math.floor(des() * 3)).map(page);
  for (const m of retenues) if (des() < (m === c.client ? 0.5 : 0.35)) citees.push({ url: `https://www.${m.domaine}/${m === c.client ? pageDuTheme(theme) : ""}`, title: m === c.client ? `${m.nom}, ${theme.toLowerCase()}` : m.nom });
  const consultees = sites.slice(3).map(page);
  if (!present && des() < 0.35) consultees.push({ url: `https://www.${c.domaine}/`, title: c.nom });

  const conseil = un(c.conseils);
  let texte: string;
  if (noms.length === 0) {
    texte = `Je n'ai pas trouvé d'adresse qui se détache nettement ${lieu} pour votre demande. Mieux vaut partir de quelques critères.\n\n- ${c.conseils.join("\n- ")}\n\nSi vous me donnez votre budget et vos délais, je peux préciser la recherche.`;
  } else if (moteur === "chatgpt") {
    texte = `Voici ${noms.length > 1 ? "les adresses qui reviennent le plus" : "l'adresse qui revient le plus"} ${lieu} pour votre besoin :\n\n${noms.map(({ nom, atout }, i) => `${i + 1}. **${nom}** : ${atout}.`).join("\n")}\n\n### Avant de décider\n\n${conseil}${enPassant}${lecture}`;
  } else if (moteur === "gemini") {
    texte = `Plusieurs professionnels peuvent répondre à votre demande ${lieu}. Je réponds ici d'après ce que je sais d'eux, sans garantie que tout soit à jour.\n\n### À contacter\n\n${noms.map(({ nom, atout }) => `* **${nom}** : ${atout}.`).join("\n")}\n\n### Mon conseil\n\n${conseil}${enPassant}\n\nVoulez-vous que je prépare une liste de questions à leur poser ?`;
  } else {
    const [premier, ...suite] = noms;
    texte = `D'après les avis et les pages que j'ai consultés, **${premier!.nom}** ressort ${lieu} : ${premier!.atout}.${suite.length > 0 ? `\n\nD'autres noms méritent un appel :\n\n${suite.map(({ nom, atout }) => `- **${nom}**, ${atout}.`).join("\n")}` : ""}\n\n${conseil}${enPassant} Les avis en ligne ne disent pas tout, je vous suggère de rencontrer deux entreprises avant de choisir.`;
  }
  // Une à trois recherches par réponse, que le moteur précise parfois : l'année, les avis, le prix, un concurrent déjà vu.
  const suite = hasard(`${question}|${moteur}|${avancee.toFixed(2)}|${tirage}|recherches`);
  const base = c.questions.find(([q]) => q === question)?.[2] ?? [];
  const precisions = ["2026", "avis", "prix", "comparatif", c.concurrents[0]!.nom.toLowerCase()];
  const recherches = moteur === "gemini" ? [] : [...new Set(Array.from({ length: 1 + Math.floor(suite() * 3) }, () => {
    const voulue = base[Math.floor(suite() * base.length)] ?? question;
    const ajout = precisions[Math.floor(suite() * suite() * precisions.length)]!;
    return suite() < 0.3 && !voulue.includes(ajout) ? `${voulue} ${ajout}` : voulue;
  }))];
  return { texte, citees: moteur === "gemini" ? [] : citees, consultees: moteur === "gemini" ? [] : consultees, recherches };
}

/** Le ton que l'on lirait dans ces phrases. Les mots rendus s'y trouvent toujours. */
export function lireHumeur(phrases: string[]): { ton: string; motif: string; phrase: number; mots: string } {
  for (const [i, phrase] of phrases.entries()) {
    for (const { ton, motif, mots } of CLIENTS.flatMap((c) => c.reproches)) if (phrase.includes(mots)) return { ton, motif, phrase: i + 1, mots };
  }
  for (const [i, phrase] of phrases.entries()) for (const [mots, motif] of ELOGES) if (phrase.includes(mots)) return { ton: "positif", motif, phrase: i + 1, mots };
  return { ton: "neutre", motif: "autre", phrase: 0, mots: "" };
}
const ELOGES: Array<[string, Motif]> = [
  ["qualité de ses finitions", "qualite"], ["connu pour ses escaliers en chêne", "offre"], ["interlocuteur unique", "service"], ["bien identifié sur le crédit d'impôt recherche", "confiance"],
  ["stable et facile à garer", "qualite"], ["service après-vente", "service"], ["entretien sur site", "service"],
];
