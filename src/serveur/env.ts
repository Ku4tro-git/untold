export interface Env {
  DB: D1Database;
  /** Limiteurs de débit de Cloudflare : ils agissent avant toute lecture de la base. */
  LIMITE_SENSIBLE?: RateLimit;
  LIMITE_GENERALE?: RateLimit;
  /** Adresse complète de l'interface, par exemple "https://monagence.github.io/untold/". Aucun autre site n'est servi. */
  INTERFACE?: string;
  /** Clé maîtresse de 32 octets au moins, dont dérivent toutes les signatures. */
  SECRET_APPLICATION?: string;
  /** Code à usage unique qui autorise la création d'un compte administrateur. */
  CODE_INSTALLATION?: string;
  OPENAI_API_KEY?: string;
  GEMINI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  /** Facultatifs : sans eux, l'onglet Performance explique comment relier Google. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Réponses demandées à chaque moteur par passage d'une minute. */
  TACHES_PAR_MOTEUR?: string;
  /** Taille maximale de la base en mégaoctets : 500 sur l'offre gratuite, valeur retenue par défaut. */
  TAILLE_BASE_MO?: string;
}
