/** Refus volontaire, dont le message peut être montré à l'utilisateur. */
export class Refus extends Error {
  readonly statut: number;
  readonly code: string;
  constructor(statut: number, code: string, message: string) {
    super(message);
    this.statut = statut;
    this.code = code;
  }
}

export const introuvable = (): Refus => new Refus(404, "introuvable", "Cette page ou cette donnée n'existe pas.");
export const interdit = (): Refus => new Refus(403, "interdit", "Votre compte n'a pas accès à cette action.");
export const nonConnecte = (): Refus => new Refus(401, "non_connecte", "Votre session a expiré. Reconnectez-vous.");
