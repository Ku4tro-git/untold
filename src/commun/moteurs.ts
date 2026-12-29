// Les trois moteurs, leurs modèles et leurs tarifs publics.
// Tarifs relevés le 24 décembre 2026, en dollars :
//   OpenAI     https://developers.openai.com/api/docs/pricing
//   Google     https://aistudio.google.com/docs/pricing (tarif en vigueur au 1er janvier 2027)
//   Anthropic  https://platform.claude.com/docs/en/about-claude/pricing
// Un tarif ou un modèle qui change se corrige dans Réglages, sans toucher au code.

export const MOTEURS = ["chatgpt", "gemini", "claude"] as const;
export type MoteurId = (typeof MOTEURS)[number];

export type Tarif = {
  /** Dollars par million de jetons lus, ce qui revient à des millionièmes de dollar par jeton. */
  entree: number;
  sortie: number;
  /** Dollars pour mille recherches web. */
  recherche: number;
  /** Recherches gratuites chaque mois. */
  offertes: number;
};

export type ReglageMoteur = Tarif & {
  modele: string;
  rechercheWeb: boolean;
  /** Plafond de recherches par réponse, là où le fournisseur l'accepte. */
  recherchesMax: number;
};

type Fiche = {
  nom: string;
  editeur: string;
  secret: "OPENAI_API_KEY" | "GEMINI_API_KEY" | "ANTHROPIC_API_KEY";
  console: string;
  recherche: number;
  offertes: number;
  modeles: Array<{ id: string; note: string; entree: number; sortie: number }>;
  economique: string;
};

export const FICHES: Record<MoteurId, Fiche> = {
  chatgpt: {
    nom: "ChatGPT", editeur: "OpenAI", secret: "OPENAI_API_KEY", console: "https://platform.openai.com/api-keys",
    recherche: 10, offertes: 0, economique: "gpt-6.1-terra",
    modeles: [
      { id: "chat-latest", note: "le modèle de ChatGPT", entree: 5, sortie: 30 },
      { id: "gpt-6.2-sol", note: "intermédiaire", entree: 2, sortie: 10 },
      { id: "gpt-6.1-terra", note: "économique", entree: 1, sortie: 5 },
      { id: "gpt-6-luna", note: "entrée de gamme", entree: 0.1, sortie: 0.5 },
    ],
  },
  gemini: {
    nom: "Gemini", editeur: "Google", secret: "GEMINI_API_KEY", console: "https://aistudio.google.com/apikey",
    recherche: 14, offertes: 5000, economique: "gemini-3.5-flash-lite",
    modeles: [
      { id: "gemini-3.8-flash", note: "usage courant", entree: 1.5, sortie: 7.5 },
      { id: "gemini-3.5-flash-lite", note: "économique", entree: 0.3, sortie: 2.5 },
      { id: "gemini-4-neon", note: "avancé", entree: 3, sortie: 15 },
    ],
  },
  claude: {
    nom: "Claude", editeur: "Anthropic", secret: "ANTHROPIC_API_KEY", console: "https://platform.claude.com/settings/keys",
    recherche: 10, offertes: 0, economique: "claude-haiku-5-5",
    modeles: [
      { id: "claude-sonnet-5-6", note: "intermédiaire", entree: 2, sortie: 10 },
      { id: "claude-haiku-5-5", note: "économique", entree: 0.1, sortie: 0.5 },
      { id: "claude-opus-5-6", note: "avancé", entree: 4, sortie: 20 },
    ],
  },
};

export function reglageParDefaut(moteur: MoteurId): ReglageMoteur {
  const fiche = FICHES[moteur];
  const modele = fiche.modeles[0]!;
  return {
    modele: modele.id, entree: modele.entree, sortie: modele.sortie,
    recherche: fiche.recherche, offertes: fiche.offertes,
    // Les conditions de Google interdisent d'analyser les réponses appuyées sur sa recherche :
    // l'option reste coupée tant que l'administrateur ne l'active pas lui-même.
    rechercheWeb: moteur !== "gemini",
    recherchesMax: 3,
  };
}

/** Coût en millionièmes de dollar. `dejaFaites` : recherches déjà comptées ce mois-ci. */
export function coutDe(
  tarif: Tarif, usage: { entree: number; sortie: number; recherches: number }, dejaFaites = 0,
): number {
  const gratuites = Math.max(0, Math.min(usage.recherches, tarif.offertes - dejaFaites));
  return Math.ceil(usage.entree * tarif.entree + usage.sortie * tarif.sortie + (usage.recherches - gratuites) * tarif.recherche * 1000);
}

/** Estimation avant la première mesure réelle : environ deux recherches et une réponse d'une page. */
export function estimationParDefaut(reglage: ReglageMoteur, dejaFaites = 0): number {
  const usage = reglage.rechercheWeb
    ? { entree: 16000, sortie: 1200, recherches: 2 }
    : { entree: 200, sortie: 1800, recherches: 0 };
  return coutDe(reglage, usage, dejaFaites);
}

/** Ce qui fait le prix d'une réponse. Un coût moyen n'est repris que pour un profil identique. */
export const profilDe = (r: ReglageMoteur): string =>
  [r.modele, r.rechercheWeb ? r.recherchesMax : 0, r.entree, r.sortie, r.recherche].join(" ");
