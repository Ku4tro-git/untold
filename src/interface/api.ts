import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { transporter, type Methode } from "./transport.ts";

export class ErreurApi extends Error {
  readonly statut: number;
  readonly code: string;
  constructor(statut: number, code: string, message: string) {
    super(message);
    this.statut = statut;
    this.code = code;
  }
}

type Reactions = { confirmer: () => Promise<void>; deconnecter: () => void };
let reactions: Reactions = { confirmer: () => Promise.reject(new Error("non branché")), deconnecter: () => {} };
/** Branche la demande de confirmation et le retour à la connexion, définis plus haut dans l'interface. */
export const brancher = (r: Reactions): void => { reactions = r; };

export async function envoyer<T = unknown>(methode: Methode, chemin: string, corps?: unknown, confirme = false): Promise<T> {
  let recu: { statut: number; donnees: unknown };
  try {
    recu = await transporter(methode, chemin, corps);
  } catch {
    throw new ErreurApi(0, "reseau", "Serveur injoignable. Vérifiez votre connexion, puis réessayez.");
  }
  if (recu.statut >= 200 && recu.statut < 300) return recu.donnees as T;
  const { code = "erreur", message = "Une erreur est survenue. Réessayez dans un instant." } = (recu.donnees ?? {}) as { code?: string; message?: string };
  if (code === "confirmation" && !confirme) {
    await reactions.confirmer();
    return envoyer<T>(methode, chemin, corps, true);
  }
  if (code === "non_connecte") { oublierLectures(); reactions.deconnecter(); }
  throw new ErreurApi(recu.statut, code, message);
}

export const messageDe = (erreur: unknown): string => (erreur instanceof ErreurApi ? erreur.message : "Une erreur est survenue. Réessayez dans un instant.");

export type Ressource<T> = {
  donnees: T | null;
  erreur: ErreurApi | null;
  /** Vrai au premier chargement comme aux suivants. */
  enCours: boolean;
  recharger: () => Promise<void>;
};

/** Dernières lectures, pour revenir sur une page sans repasser par le vide. En mémoire vive seulement, vidées en quittant la session. */
const lectures = new Map<string, unknown>();
const LECTURES = 24;
export const oublierLectures = (): void => lectures.clear();
function garderLecture(chemin: string, donnees: unknown): void {
  lectures.delete(chemin);
  lectures.set(chemin, donnees);
  if (lectures.size > LECTURES) lectures.delete(lectures.keys().next().value!);
}

/**
 * Lit une adresse. Quand elle change, l'affichage précédent reste en place le temps du chargement.
 * `garder` : la page montre d'abord sa dernière lecture, puis se met à jour. À réserver aux écrans que l'on lit : un formulaire
 * rempli avec une lecture ancienne écraserait ce que quelqu'un d'autre vient d'enregistrer.
 */
export function useDonnees<T>(chemin: string | null, garder = false): Ressource<T> {
  const [etat, setEtat] = useState<{ donnees: T | null; erreur: ErreurApi | null; enCours: boolean }>(() => ({ donnees: garder && chemin ? ((lectures.get(chemin) as T | undefined) ?? null) : null, erreur: null, enCours: true }));
  const demande = useRef(0);
  /** Adresse dont viennent les données affichées. */
  const lue = useRef<string | null>(garder && chemin && lectures.has(chemin) ? chemin : null);
  const charger = useCallback(async () => {
    if (!chemin) return;
    const numero = ++demande.current;
    const gardee = garder ? (lectures.get(chemin) as T | undefined) : undefined;
    if (gardee !== undefined) lue.current = chemin;
    setEtat((e) => ({ ...e, ...(gardee !== undefined && { donnees: gardee }), enCours: true }));
    try {
      const donnees = await envoyer<T>("GET", chemin);
      if (garder && numero === demande.current) garderLecture(chemin, donnees);
      if (numero !== demande.current) return;
      lue.current = chemin;
      setEtat({ donnees, erreur: null, enCours: false });
    } catch (e) {
      if (numero !== demande.current) return;
      const erreur = e instanceof ErreurApi ? e : new ErreurApi(0, "erreur", messageDe(e));
      // Le réseau a manqué pendant une mise à jour : ce qui est à l'écran reste vrai. Un refus du serveur, lui, efface tout.
      const conserver = erreur.statut === 0 && lue.current === chemin;
      setEtat((avant) => ({ donnees: conserver ? avant.donnees : null, erreur, enCours: false }));
    }
  }, [chemin]);
  useEffect(() => {
    void charger();
    return () => { demande.current++; };
  }, [charger]);
  return { ...etat, recharger: charger };
}

/** Lance une action en suivant son attente et son erreur. */
export function useAction<A extends unknown[]>(action: (...args: A) => Promise<unknown>): { lancer: (...args: A) => Promise<boolean>; enCours: boolean; erreur: string | null; effacer: () => void } {
  const [etat, setEtat] = useState<{ enCours: boolean; erreur: string | null }>({ enCours: false, erreur: null });
  const lancer = async (...args: A): Promise<boolean> => {
    setEtat({ enCours: true, erreur: null });
    try {
      await action(...args);
      setEtat({ enCours: false, erreur: null });
      return true;
    } catch (erreur) {
      setEtat({ enCours: false, erreur: messageDe(erreur) });
      return false;
    }
  };
  return { ...etat, lancer, effacer: () => setEtat((e) => ({ ...e, erreur: null })) };
}
