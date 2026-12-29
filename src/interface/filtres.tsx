// Les filtres communs à tous les onglets d'un site. Ils restent en place quand on passe d'un onglet à l'autre.

import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { FICHES, MOTEURS, type MoteurId } from "../commun/moteurs.ts";
import type { Filtres, LigneClient } from "../commun/types.ts";
import { Selection } from "./composants/base.tsx";
import { useSession } from "./composants/cadre.tsx";
import { datePleine } from "./format.ts";
import { PERIODES } from "./textes.ts";

const NEUTRES: Filtres = { periode: "dernier", moteur: "tous", theme: null };
/** Un compte client passe une fois par mois environ : il ouvre sur trente jours, l'agence sur le relevé du moment. */
const NEUTRES_CLIENT: Filtres = { ...NEUTRES, periode: "30" };

/** Choix gardés d'un onglet à l'autre, jusqu'à la fermeture de la page. La clé porte l'identifiant du site. */
const memoire = new Map<string, unknown>();
export const oublierChoix = (): void => memoire.clear();
export const retenir = (cle: string, valeur: unknown): void => { memoire.set(cle, valeur); };
/** Lit un choix confié par la page d'avant, une seule fois : il ne doit pas resservir à la visite suivante. */
export function usePasse<T>(cle: string, defaut: T): [T, (valeur: T) => void] {
  const [valeur, setValeur] = useState<T>(() => (memoire.has(cle) ? (memoire.get(cle) as T) : defaut));
  useEffect(() => { memoire.delete(cle); }, [cle]);
  return [valeur, setValeur];
}
export function useRetenu<T>(cle: string, defaut: T): [T, (valeur: T) => void] {
  const [valeur, setValeur] = useState<T>(() => (memoire.has(cle) ? (memoire.get(cle) as T) : defaut));
  return [valeur, (suivante) => { retenir(cle, suivante); setValeur(suivante); }];
}

/** Suite d'adresse de ces filtres, pour l'API. */
export const versAdresse = ({ periode, moteur, theme }: Filtres): string => `periode=${periode}&moteur=${moteur}${theme === null ? "" : `&theme=${encodeURIComponent(theme)}`}`;

export function useFiltres(site: string): { filtres: Filtres; changer: (suite: Partial<Filtres>) => void; adresse: string } {
  const themes = useSite(site)?.themes;
  const [lus, garder] = useRetenu(`filtres:${site}`, useSession().moi.role === "client" ? NEUTRES_CLIENT : NEUTRES);
  // Un thème renommé ou vidé depuis ne filtre plus rien.
  const filtres = lus.theme !== null && themes && !themes.includes(lus.theme) ? { ...lus, theme: null } : lus;
  return { filtres, changer: (suite) => garder({ ...filtres, ...suite }), adresse: versAdresse(filtres) };
}

/** À qui le client est comparé, choix commun à l'aperçu et à l'onglet Concurrents. */
export type Comparees = "suivies" | "geo";
export const useComparees = (site: string): [Comparees, (valeur: Comparees) => void] => useRetenu<Comparees>(`comparees:${site}`, "suivies");
export const ChoixMarques = ({ valeur, onChange }: { valeur: Comparees; onChange: (valeur: Comparees) => void }) => (
  <div class="choix" role="group" aria-label="Marques comparées au client">
    <button type="button" aria-pressed={valeur === "suivies"} onClick={() => onChange("suivies")}>Marques suivies</button>
    <button type="button" aria-pressed={valeur === "geo"} onClick={() => onChange("geo")}>Concurrents GEO</button>
  </div>
);

export const useSite = (id: string): LigneClient | undefined => useSession().clients.donnees?.find((c) => c.id === id);

/** Nom d'un site dans son projet : le domaine quand le projet en a plusieurs, la marque sinon. */
export const nommerSite = (site: LigneClient, tous: LigneClient[]): string =>
  tous.some((c) => c.id !== site.id && c.projet.id === site.projet.id) ? (site.domaine ?? site.nom) : site.nom;

export const TOUS_MOTEURS: ReadonlyArray<readonly [Filtres["moteur"], string]> = [["tous", "Tous moteurs"], ...MOTEURS.map((m): [MoteurId, string] => [m, FICHES[m].nom])];

/** Dit qu'une période trop longue n'a pas été lue en entier. */
export const Coupure = ({ depuis }: { depuis: number | null }) => (depuis === null ? null
  : <p class="discret coupure">Période trop longue pour être lue en entier : seuls les relevés depuis le {datePleine(depuis)} sont comptés</p>);

/** `children` : les filtres propres à l'onglet, à la suite des filtres communs. */
export function BarreFiltres({ site, filtres, changer, children }: { site: string; filtres: Filtres; changer: (suite: Partial<Filtres>) => void; children?: ComponentChildren }) {
  const themes = useSite(site)?.themes ?? [];
  // "*" ne peut pas être confondu avec un thème : les thèmes le voient toujours suivi d'un nom.
  const options: Array<[string, string]> = [["*", "Tous les thèmes"], ...themes.map((t): [string, string] => [`=${t}`, t || "Sans thème"])];
  return (
    <div class="filtres">
      <Selection discret libelle="Période" valeur={filtres.periode} onChange={(periode) => changer({ periode })} options={PERIODES} />
      <Selection discret libelle="Moteur" valeur={filtres.moteur} onChange={(moteur) => changer({ moteur })} options={TOUS_MOTEURS} />
      {themes.length > 1 && <Selection discret libelle="Thème" valeur={filtres.theme === null ? "*" : `=${filtres.theme}`} onChange={(v) => changer({ theme: v === "*" ? null : v.slice(1) })} options={options} />}
      {children}
    </div>
  );
}
