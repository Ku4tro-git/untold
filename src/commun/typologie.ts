// À quel genre de site appartient une source. Une liste de sites connus, puis quelques mots du domaine.
// Ce qui n'est pas reconnu reste sans genre : mieux vaut le dire que deviner.

import { appartientA } from "./urls.ts";

export const GENRES = ["client", "concurrent", "avis", "social", "presse", "reference", "commerce", "autre"] as const;
export type Genre = (typeof GENRES)[number];

export const NOMS_GENRES: Record<Genre, string> = {
  client: "Site de la marque", concurrent: "Concurrents suivis", avis: "Annuaires, avis et guides", social: "Réseaux et forums",
  presse: "Presse et blogs", reference: "Institutions et encyclopédies", commerce: "Boutiques en ligne", autre: "Autres sites",
};

const CONNUS: Partial<Record<Genre, string[]>> = {
  avis: [
    "pagesjaunes.fr", "trustpilot.com", "tripadvisor.fr", "tripadvisor.com", "yelp.fr", "yelp.com", "google.com", "avis-verifies.com", "houzz.fr", "habitatpresto.com", "travaux.com",
    "quotatis.fr", "starofservice.com", "allovoisins.com", "malt.fr", "malt.com", "g2.com", "capterra.fr", "capterra.com", "getapp.fr", "appvizer.fr", "sortlist.fr", "sortlist.com", "clutch.co",
    "doctolib.fr", "thefork.fr", "booking.com", "glassdoor.fr", "societe.com", "pappers.fr", "europages.fr", "kompass.com", "lesfurets.com", "meilleurtaux.com", "infonet.fr", "118712.fr", "plus-que-pro.fr",
  ],
  social: [
    "reddit.com", "youtube.com", "youtu.be", "linkedin.com", "facebook.com", "instagram.com", "tiktok.com", "x.com", "twitter.com", "pinterest.fr", "pinterest.com", "quora.com", "medium.com",
    "stackoverflow.com", "stackexchange.com", "discord.com", "commentcamarche.net", "jeuxvideo.com", "hardware.fr", "forumconstruire.com", "threads.com", "threads.net", "bsky.app", "github.com",
  ],
  presse: [
    "lemonde.fr", "lefigaro.fr", "liberation.fr", "leparisien.fr", "lesechos.fr", "latribune.fr", "ouest-france.fr", "20minutes.fr", "bfmtv.com", "francetvinfo.fr", "franceinfo.fr", "radiofrance.fr",
    "capital.fr", "challenges.fr", "lexpress.fr", "lepoint.fr", "nouvelobs.com", "sudouest.fr", "lavoixdunord.fr", "ladepeche.fr", "actu.fr", "usine-digitale.fr", "usinenouvelle.com", "journaldunet.com",
    "journaldugeek.com", "numerama.com", "01net.com", "lesnumeriques.com", "clubic.com", "maddyness.com", "frenchweb.fr", "forbes.fr", "forbes.com", "quechoisir.org", "60millions-mag.com", "marieclaire.fr",
    "cotemaison.fr", "deco.fr", "bienpublic.com", "leprogres.fr", "nytimes.com", "theguardian.com", "bbc.com", "reuters.com", "techcrunch.com",
  ],
  reference: ["wikipedia.org", "wikidata.org", "wikihow.com", "legifrance.gouv.fr", "service-public.fr", "service-public.gouv.fr", "insee.fr", "ademe.fr", "anah.gouv.fr", "bpifrance.fr", "bpifrance-creation.fr", "cci.fr", "inpi.fr", "larousse.fr", "has-sante.fr", "europa.eu"],
  commerce: ["amazon.fr", "amazon.com", "cdiscount.com", "fnac.com", "darty.com", "leroymerlin.fr", "castorama.fr", "manomano.fr", "ikea.com", "decathlon.fr", "boulanger.com", "ebay.fr", "etsy.com", "leboncoin.fr", "aliexpress.com", "rakuten.com", "alltricks.fr"],
};

/** Mots cherchés dans le domaine, entre deux points ou deux tirets, dans l'ordre. */
const INDICES: ReadonlyArray<readonly [Genre, RegExp]> = [
  ["social", /(^|[.-])(forum|forums|communaute|community)([.-]|$)/],
  ["avis", /(^|[.-])(avis|annuaire|annuaires|comparatif|comparatifs|comparateur|compare|comparee|meilleur|meilleurs|devis|review|reviews|guide|guides)([.-]|$)/],
  ["presse", /(^|[.-])(journal|gazette|mag|magazine|presse|actu|actus|news|infos|blog|revue|tribune|essais)([.-]|$)/],
  ["reference", /(\.gouv\.fr|\.gov|\.edu|\.gouv\.qc\.ca|\.admin\.ch|\.gov\.uk)$|(^|[.-])(mairie|ville|wiki|universite|ministere|prefecture)([.-]|$)|(^|\.)univ-/],
  ["commerce", /(^|[.-])(shop|boutique)([.-]|$)/],
];

/** Genre d'un domaine. Le site du client et ceux des concurrents suivis passent avant tout le reste. */
export function genreDe(domaine: string, marque: { estClient: boolean } | null): Genre {
  if (marque) return marque.estClient ? "client" : "concurrent";
  for (const genre of GENRES) if (CONNUS[genre]?.some((reference) => appartientA(domaine, reference))) return genre;
  return INDICES.find(([, motif]) => motif.test(domaine))?.[0] ?? "autre";
}
