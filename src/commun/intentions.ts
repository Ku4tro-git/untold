// Ce que cherche la personne qui pose une question : son intention, l'étape de son achat, et si elle a déjà une marque
// en tête. Tout se lit dans les mots de la question, au moment de l'affichage : aucun appel payant, rien à remplir.

import { trouver, type Marque } from "./detection.ts";
import { sansAccent } from "./mots.ts";

export const INTENTIONS = ["informationnelle", "commerciale", "transactionnelle"] as const;
export type Intention = (typeof INTENTIONS)[number];
export const ETAPES = ["sensibilisation", "consideration", "decision"] as const;
export type Etape = (typeof ETAPES)[number];
export const PORTEES = ["sans", "client", "concurrent"] as const;
/** La question nomme le client, un concurrent suivi sans le client, ou aucune marque suivie. */
export type Portee = (typeof PORTEES)[number];
export type Profil = { intention: Intention; etape: Etape; marque: Portee };

export const NOMS_INTENTIONS: Record<Intention, string> = { informationnelle: "Informationnelle", commerciale: "Commerciale", transactionnelle: "Transactionnelle" };
export const NOMS_ETAPES: Record<Etape, string> = { sensibilisation: "Sensibilisation", consideration: "Considération", decision: "Décision" };

/** La première règle qui convient l'emporte. Les mots sont comparés sans accent. */
const REGLES: ReadonlyArray<readonly [Intention, RegExp]> = [
  // Un prix, un devis, une commande : la personne est prête à payer.
  ["transactionnelle", /\b(prix|tarifs?|devis|abonnements?|promo\w*|remises?|acheter|achat|commander|reserver|louer|souscrire|s'inscrire|inscri(s|vez)\b.*|essai gratuit|livraison (gratuite|rapide)|coute(nt)?|coutent|pricing|buy|order)\b|\bcout (de|d'|du|des|moyen)/],
  // "Quels critères pour choisir" demande une méthode, pas une adresse.
  ["informationnelle", /\b(criteres?|comment (bien )?choisir|a quoi faire attention|(regarder|verifier) avant)\b/],
  ["commerciale", /\b(meilleure?s?|avis|recommand\w+|conseill\w+|compar\w+|alternatives?|versus|vs|choisir|fiables?|(aupres de|a|vers|chez) qui|best|top \d+)\b/],
  ["informationnelle", /\b(comment|pourquoi|combien|en quoi|qu'est-ce|c'est quoi|a quoi (sert|servent)|definition|differences?|faut-il|peut-on|doit-on|quand|quel(le)?s? (est|sont) (le|la|les|l')|how|why|what is)\b/],
  // "Quelle entreprise", "qui peut", "je cherche" : la personne veut des noms.
  ["commerciale", /\b(quel(le)?s?|qui|je cherche|trouver|marques?|which)\b/],
];

export const intentionDe = (question: string): Intention => {
  const lue = sansAccent(question).replace(/\u2019/g, "'");
  return REGLES.find(([, regle]) => regle.test(lue))?.[0] ?? "informationnelle";
};

/**
 * L'étape suit l'intention, et avance d'un cran quand la question nomme déjà une marque suivie : on ne demande
 * pas l'avis des clients de telle maison avant de l'avoir repérée.
 */
export function profiler(question: string, marques: Array<Marque & { estClient: boolean }>): Profil {
  const nommees = new Set(trouver(question, marques).map((o) => o.marqueId));
  const marque: Portee = nommees.size === 0 ? "sans" : marques.some((m) => m.estClient && nommees.has(m.id)) ? "client" : "concurrent";
  const intention = intentionDe(question);
  return { intention, marque, etape: ETAPES[Math.min(2, INTENTIONS.indexOf(intention) + (marque === "sans" ? 0 : 1))]! };
}
