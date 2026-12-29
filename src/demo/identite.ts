// La démonstration ne demande et n'envoie aucun identifiant : la connexion y est simulée.
import type { Role } from "../commun/types.ts";
import { ErreurApi } from "../interface/api.ts";

const indisponible = (..._: unknown[]): Promise<never> => Promise.reject(new ErreurApi(0, "demo", "Dans la démonstration, aucun compte n'est créé ni modifié."));
const accepte = (..._: unknown[]): Promise<void> => Promise.resolve();

export type Invitation = { nom: string; role: Role; client: string | null; email: string | null; motDePasse: boolean };
export const clesDisponibles = (): boolean => true;
export const aUneSession = (): Promise<boolean> => Promise.resolve(true);
export const oublier = accepte;
export const oublierRefusee = accepte;
export const deconnecter = accepte;
export const connecter = accepte;
export const connecterParCle = accepte;
export const confirmer = accepte;
export const confirmerParCle = accepte;
export const installer = indisponible;
export const lireInvitation = indisponible as (jeton: string) => Promise<Invitation>;
export const accepter = indisponible;
export const utiliserCode = indisponible;
export const changerMotDePasse = indisponible;
export const ajouterCle = indisponible;
