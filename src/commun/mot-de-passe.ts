// Règles communes au navigateur, qui transforme le mot de passe, et au serveur, qui n'en voit que le résultat.

/** PBKDF2 avec HMAC-SHA-256 : nombre de tours conseillé par l'OWASP. En changer rend les mots de passe déjà choisis inutilisables. */
export const TOURS = 600_000;
export const LONGUEUR_MIN = 12;
export const LONGUEUR_MAX = 200;

/** Deux façons d'écrire la même adresse désignent le même compte. */
export const normaliserEmail = (email: string): string => email.normalize("NFKC").trim().toLowerCase();
