// Le format d'une page citée : listicle, article, fiche, profil. Il se lit dans son adresse et dans son titre, sans
// ouvrir la page. Ce qui n'est pas reconnu le reste : mieux vaut le dire que deviner.

import { sansAccent } from "./mots.ts";
import { adresseSure, appartientA, domaineDe } from "./urls.ts";
import type { Genre } from "./typologie.ts";

export const FORMATS = ["listicle", "comparatif", "guide", "article", "fiche", "profil", "rubrique", "discussion", "video", "tarifs", "service", "aide", "document", "accueil", "autre"] as const;
export type Format = (typeof FORMATS)[number];

export const NOMS_FORMATS: Record<Format, string> = {
  listicle: "Listicle", comparatif: "Comparatif", guide: "Guide pratique", article: "Article", fiche: "Fiche", profil: "Profil", rubrique: "Rubrique ou annuaire", discussion: "Discussion",
  video: "Vidéo", tarifs: "Tarifs", service: "Page de service", aide: "Aide et documentation", document: "Document à télécharger", accueil: "Page d'accueil", autre: "Format non reconnu",
};

/** Sites dont l'adresse suffit, quel que soit le titre. */
const PLATEFORMES: ReadonlyArray<readonly [sites: string[], chemin: RegExp, format: Format]> = [
  [["youtube.com"], /^\/(@|channel\/|c\/|user\/)/, "profil"],
  [["youtube.com", "youtu.be", "vimeo.com", "dailymotion.com"], /^\/./, "video"],
  [["tiktok.com"], /\/video\//, "video"],
  [["facebook.com", "instagram.com"], /\/(reel|reels|videos|watch)\b/, "video"],
  [["facebook.com"], /^\/groups\//, "discussion"],
  [["reddit.com", "quora.com", "stackoverflow.com", "stackexchange.com"], /^\/./, "discussion"],
  [["linkedin.com"], /^\/(in|company|school|showcase)\//, "profil"],
  [["linkedin.com"], /^\/(pulse|posts)\//, "article"],
  [["facebook.com", "instagram.com", "x.com", "twitter.com", "threads.com", "threads.net", "tiktok.com", "pinterest.fr", "pinterest.com", "bsky.app"], /^\/(profile\/)?[^/]+\/?$/, "profil"],
  [["wikipedia.org", "medium.com"], /^\/[^/]+\/./, "article"],
  [["tripadvisor.fr", "tripadvisor.com"], /_review-/, "fiche"],
  [["tripadvisor.fr", "tripadvisor.com"], /^\/(restaurants|attractions|hotels)-/, "rubrique"],
  [["trustpilot.com"], /^\/review\//, "fiche"],
  [["google.com"], /^\/maps\/place\//, "fiche"],
];

/** Mots du titre ou de la fin de l'adresse. La première règle qui convient l'emporte. */
const TITRES: ReadonlyArray<readonly [Format, RegExp]> = [
  ["comparatif", /\b(comparatifs?|comparaisons?|comparer|versus|vs|alternatives?)\b/],
  ["listicle", /\btop \d+\b|\b(meilleure?s?|best)\b(?! (prix|tarifs?|offres?|price))|\b(classement|palmares|selection)\b|^(les |nos )?\d{1,2} (?!rue|avenue|boulevard|place|bis|ans|mois|jours|heures|m2)[a-z]{3}/],
  ["guide", /\b(guides?|tutoriels?|tutos?|comment|conseils|astuces|etapes|bien choisir|mode d'emploi|how to)\b/],
];

/** Dossiers de l'adresse. `suivi` : le format ne vaut que pour une page rangée dedans, pas pour le dossier lui-même. */
const DOSSIERS: ReadonlyArray<readonly [Format, RegExp, suivi: boolean]> = [
  ["discussion", /^(forums?|topics?|threads?|discussions?|sujets?|viewtopic.*|communaute|community)$/, false],
  ["tarifs", /^(nos-)?(tarifs?|prix|pricing|prices)$/, false],
  ["aide", /^(aide|support|help|faq|docs?|documentation|centre-d-aide|help-center)$/, false],
  ["article", /^(blogs?|articles?|actualites?|actus?|news|magazine|posts?|dossiers?|presse|journal)$/, true],
  ["rubrique", /^(categorie|categories|category|collections?|annuaires?|directory|tags?|rubriques?|themes?)$/, false],
  ["profil", /^(profils?|profiles?|auteurs?|authors?|membres?|members?|users?)$/, true],
  ["profil", /^(a-propos|about|about-us|qui-sommes-nous|equipe|notre-equipe|team)$/, false],
  ["video", /^videos?$/, true],
  ["fiche", /^(produits?|products?|p|dp|fiches?|pros?|reviews?|avis|entreprises?|etablissements?|societes?|software|item)$/, true],
  ["rubrique", /^(produits?|products?|boutique|shop|avis|entreprises?|blogs?|articles?|actualites?|actus?|news|magazine|videos?)$/, false],
  ["service", /^((nos-)?(services?|prestations?|solutions?|realisations?|offres?|metiers?|savoir-faire)|fonctionnalites|features|portfolio)$/, false],
];

export function formatDe(adresse: string, titre: string, genre: Genre): Format {
  const url = adresseSure(adresse);
  // Gemini donne une redirection de Google à la place de l'adresse : elle ne dit rien de la page.
  if (!url || appartientA(domaineDe(url), "vertexaisearch.cloud.google.com")) return "autre";
  const domaine = domaineDe(url);
  let lu = url.pathname;
  try { lu = decodeURIComponent(lu); } catch { /* Un signe mal codé : l'adresse se lit telle quelle. */ }
  const chemin = sansAccent(lu);
  if (/\.(pdf|docx?|pptx?|xlsx?|odt)$/.test(chemin)) return "document";
  const plateforme = PLATEFORMES.find(([sites, motif]) => sites.some((s) => appartientA(domaine, s)) && motif.test(chemin));
  if (plateforme) return plateforme[2];
  if (/^\/?((fr|en|fr-fr|en-us|index|accueil|home)(\.\w+)?\/?)?$/.test(chemin) && !url.search) return "accueil";

  const dossiers = chemin.split("/").filter(Boolean).map((d) => d.replace(/\.(html?|php|aspx?)$/, ""));
  const fin = (dossiers.at(-1) ?? "").replace(/[-_+]/g, " ");
  const nu = sansAccent(titre).replace(/\u2019/g, "'").trim();
  for (const [format, motif] of TITRES) if (motif.test(nu) || motif.test(fin)) return format;
  for (const [format, motif, suivi] of DOSSIERS) if (dossiers.some((d, i) => motif.test(d) && (!suivi || i < dossiers.length - 1))) return format;
  if (/^(aide|help|support|docs)\./.test(domaine)) return "aide";
  if (/^(tarifs?|nos tarifs|pricing)\b/.test(nu)) return "tarifs";
  // Une date dans l'adresse, ou un titre de presse : c'est un article.
  if (/\/20\d\d\/\d\d?\//.test(chemin) || (genre === "presse" && /[a-z0-9]+(-[a-z0-9]+){2}/.test(chemin))) return "article";
  return "autre";
}
